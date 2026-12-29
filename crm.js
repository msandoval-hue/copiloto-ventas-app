// Carga de datos del CRM (admin). Recibe el archivo compacto que genera el adapter del CRM (hoy: Pilot) y lo guarda en Supabase.
// El archivo se procesa en el servidor solo para validarlo y cargarlo en tandas; no se guarda el archivo original.
import { gunzipSync } from "zlib";
import { leerCsv, cruzarTareas, COLUMNAS_TAREAS } from "./agenda.js";

export const FORMATO = "copiloto-leads";
export const VERSION_FORMATO = 1;
export const CRMS = { pilot: { nombre: "Pilot", adapter: "adapter_pilot.py" } }; // cada CRM nuevo = un adapter nuevo + una línea aquí
export const MAX_COMPRIMIDO = 30 * 1024 * 1024;
export const MAX_DESCOMPRIMIDO = 120 * 1024 * 1024;
const TANDA_LEADS = 400, TANDA_GESTIONES = 1000, TANDA_IDS = 150;

export const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9ñ ]+/g, " ").replace(/\s+/g, " ").trim();
const txt = (v, n) => (v == null ? null : String(v).slice(0, n));
const ent = (v) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : 0);
const fecha = (v) => {
  if (!v) return null;
  let t = String(v).trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) t += "T00:00:00-05:00"; // hora de Ecuador
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(t)) t += ":00-05:00";
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(t)) t += "-05:00";
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const trozos = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

// Lee y valida el archivo. Devuelve { ok, error, datos }.
export function leerArchivo(buf) {
  let json;
  try {
    const crudo = gunzipSync(buf, { maxOutputLength: MAX_DESCOMPRIMIDO });
    json = JSON.parse(crudo.toString("utf8"));
  } catch (e) {
    return { ok: false, error: /maxOutputLength|too large/i.test(String(e?.message)) ? "El archivo es demasiado grande." : "El archivo no es un .json.gz válido del adapter." };
  }
  if (json?.formato !== FORMATO) return { ok: false, error: "Este archivo no es del formato del copiloto. Genéralo con el adapter de tu CRM." };
  if (json.version !== VERSION_FORMATO) return { ok: false, error: `Versión del formato no compatible (${json.version}). Actualiza el adapter.` };
  if (!CRMS[json.crm_tipo]) return { ok: false, error: `CRM no reconocido en el archivo: ${json.crm_tipo}` };
  if (!Array.isArray(json.leads) || !json.leads.length) return { ok: false, error: "El archivo no trae leads." };
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(json.corte || ""))) return { ok: false, error: "El archivo no trae la fecha de corte." };
  return { ok: true, datos: json };
}

// Un lead del archivo -> fila de la tabla leads. Devuelve null si no sirve.
const FDT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const GRP = ["cita", "llamada", "mensaje"];
// Agenda del lead (reporte de tareas): se aceptan solo campos con la forma esperada
function tareaInd(t) {
  if (!t || typeof t !== "object") return null;
  const f = (x) => (FDT.test(String(x || "")) ? String(x) : null);
  return { n: Math.max(0, Math.min(999, parseInt(t.n) || 0)), v: Math.max(0, Math.min(999, parseInt(t.v) || 0)), f: f(t.f), g: GRP.includes(t.g) ? t.g : null,
    tp: t.tp ? String(t.tp).slice(0, 40) : null, vf: f(t.vf), vtp: t.vtp ? String(t.vtp).slice(0, 40) : null, c: f(t.c), q: t.q === "n" ? "n" : t.q === "a" ? "a" : null, dud: t.dud ? 1 : 0 };
}
export function filaLead(l, { empresaId, cargaId, perfilPorNombre }) {
  const id = txt(l?.id, 40)?.trim();
  if (!id) return null;
  const cliente = txt(l.cliente, 160) || "";
  const asesor = txt(l.asesor, 120) || "";
  const s = l.senales && typeof l.senales === "object" ? l.senales : {};
  return {
    empresa_id: empresaId, lead_id: id, carga_id: cargaId,
    cliente, nombre_busqueda: norm(cliente),
    celular_hash: txt(l.celular_hash, 64),
    asesor_crm: asesor, asesor_perfil_id: perfilPorNombre.get(norm(asesor)) || null, rol_asesor: txt(l.rol, 60),
    abierto: !!l.abierto, ganado: !!l.ganado, cierre_masivo: !!l.cierre_masivo,
    estado_crm: txt(l.estado, 60), motivo_cierre: txt(l.motivo_cierre, 120),
    origen: txt(l.origen, 160), grupo_origen: txt(l.grupo_origen, 60),
    producto: txt(l.producto, 200), grado_interes: txt(l.grado, 80),
    creado_el: fecha(l.creado), ultima_gestion: fecha(l.ultima_gestion),
    dias_sin_gestion: l.dias_sin_gestion == null ? null : ent(l.dias_sin_gestion),
    visitas: ent(l.visitas), visitas_dudosas: ent(l.visitas_dudosas), presupuestos: ent(l.presupuestos), contactos: ent(l.contactos),
    no_contesta: ent(l.no_contesta), necesidades: l.necesidades ? 1 : 0,
    score: ent(l.score), nivel: ["Alta", "Media", "Baja", "Sin evaluar"].includes(l.nivel) ? l.nivel : "Sin evaluar",
    urgencia: null, accion: txt(l.accion, 120), motivo: txt(l.porque, 600),
    senales: {
      ...Object.fromEntries(Object.entries(s).map(([k, v]) => [String(k).slice(0, 30), !!v])),
      notas: txt(l.notas, 600) || "", evidencia_visita: txt(l.evidencia_visita, 120) || "", visita_inferida: !!l.visita_inferida, cita_efectiva: ent(l.cita_efectiva),
      vis_noconf: l.visita_no_confirmada ? 1 : 0, vis_origen: l.visita_solo_origen ? 1 : 0, ppto_ev: ent(l.presupuestos_eventos), ppto_vistas: ent(l.presupuesto_vistas), ppto_vistas_cli: ent(l.presupuesto_vistas_cliente),
      ppto_ult_vista: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(l.presupuesto_ult_vista || "")) ? String(l.presupuesto_ult_vista) : null,
      otros_leads_abiertos: (Array.isArray(l.otros_leads_abiertos) ? l.otros_leads_abiertos : []).slice(0, 5).map((x) => String(x).slice(0, 40)),
      duplicado_de: l.duplicado_de ? String(l.duplicado_de).slice(0, 40) : null,
      ind: l.ind && typeof l.ind === "object"
        ? { h1c: Number.isFinite(Number(l.ind.h1c)) && l.ind.h1c !== null ? Number(l.ind.h1c) : null, g7: ent(l.ind.g7), g14: ent(l.ind.g14), ult_evento: /^\d{4}-\d{2}-\d{2}$/.test(String(l.ind.ult_evento || "")) ? l.ind.ult_evento : null, ...(tareaInd(l.ind.t) ? { t: tareaInd(l.ind.t) } : {}) }
        : null,
    },
    actualizado_el: new Date().toISOString(),
  };
}

export function filasGestiones(l, empresaId) {
  const out = [], vistas = new Set();
  for (const g of (Array.isArray(l.gestiones) ? l.gestiones : []).slice(-15)) {
    const f = fecha(g?.[0]);
    if (!f) continue;
    const fila = { empresa_id: empresaId, lead_id: String(l.id).slice(0, 40), fecha: f, tipo: txt(g[1], 80) || "gestión", texto: ((g[3] === "NO_VINO" ? "[El resultado dice que el cliente NO vino] " : "") + (txt(g[2], 400) || "")).trim() };
    // la base no admite dos gestiones idénticas (misma fecha, tipo y texto) del mismo lead: se descartan las repetidas
    const k = fila.fecha + "|" + fila.tipo + "|" + fila.texto;
    if (vistas.has(k)) continue;
    vistas.add(k);
    out.push(fila);
  }
  return out;
}

export function registrarCrm(app, { admin, auth, invalidar }) {
  const soloAdmin = (req, res, next) => (req.perfil.rol === "admin" ? next() : res.status(403).json({ error: "Solo el administrador puede hacer esto" }));
  const A = [auth, soloAdmin];
  const enCurso = new Set();
  const falla = (res, e, msg = "Error inesperado") => { console.error(e); res.status(500).json({ error: msg }); };

  async function todosLosIds(empresaId) {
    const ids = new Set();
    for (let desde = 0; ; desde += 1000) {
      const { data, error } = await admin.from("leads").select("lead_id").eq("empresa_id", empresaId).order("lead_id").range(desde, desde + 999);
      if (error) throw error;
      (data || []).forEach((r) => ids.add(r.lead_id));
      if (!data || data.length < 1000) break;
    }
    return ids;
  }
  async function mapaPerfiles(empresaId) {
    const { data, error } = await admin.from("perfiles").select("id,nombre,rol,nombre_crm,activo").eq("empresa_id", empresaId);
    if (error) throw error;
    const m = new Map();
    for (const p of data || []) if (p.nombre_crm && p.activo !== false) m.set(norm(p.nombre_crm), p.id);
    return { m, lista: data || [] };
  }

  // Estado de la empresa: CRM configurado, última carga, historial y vínculo vendedor ↔ nombre en el CRM
  app.get("/api/admin/crm", ...A, async (req, res) => {
    try {
      const empresaId = String(req.query.empresa_id || "");
      if (!empresaId) return res.status(400).json({ error: "Falta la empresa" });
      const [{ data: emp }, { data: cargas }, { lista }] = await Promise.all([
        admin.from("empresas").select("id,nombre,crm_tipo").eq("id", empresaId).maybeSingle(),
        admin.from("cargas_crm").select("id,crm_tipo,archivos,corte,leads_total,leads_nuevos,leads_actualizados,validacion,estado,creado_el").eq("empresa_id", empresaId).order("creado_el", { ascending: false }).limit(10),
        mapaPerfiles(empresaId),
      ]);
      if (!emp) return res.status(404).json({ error: "Empresa no encontrada" });
      // asesores del CRM con sus leads (para vincularlos con usuarios del copiloto)
      const cuenta = new Map();
      for (let desde = 0; ; desde += 1000) {
        const { data, error } = await admin.from("leads").select("asesor_crm,rol_asesor").eq("empresa_id", empresaId).order("lead_id").range(desde, desde + 999);
        if (error) throw error;
        for (const r of data || []) { const k = r.asesor_crm || ""; if (!k) continue; const c = cuenta.get(k) || { asesor: k, rol: r.rol_asesor, leads: 0 }; c.leads++; cuenta.set(k, c); }
        if (!data || data.length < 1000) break;
      }
      res.json({
        empresa: emp, crms: Object.entries(CRMS).map(([id, c]) => ({ id, nombre: c.nombre, adapter: c.adapter })),
        cargas: cargas || [],
        asesores: [...cuenta.values()].filter((a) => ["Vendedor", "Jefe de ventas"].includes(a.rol)).sort((a, b) => b.leads - a.leads),
        usuarios: lista.filter((p) => p.rol !== "admin" && p.activo !== false).map((p) => ({ id: p.id, nombre: p.nombre, rol: p.rol, nombre_crm: p.nombre_crm || "" })),
      });
    } catch (e) { falla(res, e, "No se pudo leer el estado del CRM"); }
  });

  // Vincula un usuario del copiloto con su nombre en el CRM (y actualiza sus leads ya cargados)
  app.put("/api/admin/crm/vinculo", ...A, async (req, res) => {
    try {
      const { empresa_id, perfil_id, nombre_crm } = req.body || {};
      if (!empresa_id || !perfil_id) return res.status(400).json({ error: "Datos incompletos" });
      const nombre = String(nombre_crm || "").trim().slice(0, 120) || null;
      const { data: p } = await admin.from("perfiles").select("id,empresa_id").eq("id", perfil_id).maybeSingle();
      if (!p || String(p.empresa_id) !== String(empresa_id)) return res.status(404).json({ error: "Usuario no encontrado en esa empresa" });
      if (nombre) {
        const { data: otro } = await admin.from("perfiles").select("id").eq("empresa_id", empresa_id).eq("nombre_crm", nombre).neq("id", perfil_id).limit(1);
        if (otro?.length) return res.status(400).json({ error: "Ese nombre del CRM ya está vinculado a otro usuario" });
      }
      const { error } = await admin.from("perfiles").update({ nombre_crm: nombre }).eq("id", perfil_id);
      if (error) throw error;
      // los leads cargados antes: quitar el vínculo anterior y poner el nuevo
      await admin.from("leads").update({ asesor_perfil_id: null }).eq("empresa_id", empresa_id).eq("asesor_perfil_id", perfil_id);
      if (nombre) await admin.from("leads").update({ asesor_perfil_id: perfil_id }).eq("empresa_id", empresa_id).eq("asesor_crm", nombre);
      invalidar?.();
      res.json({ ok: true });
    } catch (e) { falla(res, e, "No se pudo guardar el vínculo"); }
  });


  // ---------- Agenda: reporte de tareas pendientes del CRM (CSV directo, se procesa aquí) ----------
  // Cuerpo: el CSV tal cual (Content-Type text/csv). Parámetros: empresa_id, fecha (AAAA-MM-DD HH:MM, hora en que se descargó el reporte), simular, forzar.
  // Actualiza solo la agenda de los leads abiertos de los vendedores que aparecen en el reporte; no toca el resto del CRM.
  const MAX_CSV = 5 * 1024 * 1024;
  const leerCuerpo = (req) => new Promise((ok, ko) => {
    if (Buffer.isBuffer(req.body) && req.body.length) return ok(req.body);
    if (typeof req.body === "string" && req.body) return ok(Buffer.from(req.body));
    let n = 0; const b = [];
    req.on("data", (c) => { n += c.length; if (n > MAX_CSV) { ko(Object.assign(new Error("El archivo es demasiado grande"), { http: 413 })); req.destroy(); } else b.push(c); });
    req.on("end", () => ok(Buffer.concat(b))); req.on("error", ko);
  });
  const ahoraEc = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
  const msEc = (s) => new Date(s.replace(" ", "T") + ":00-05:00").getTime();
  app.post("/api/admin/crm/agenda", ...A, async (req, res) => {
    const empresaId = String(req.query.empresa_id || "");
    const simular = req.query.simular !== "0", forzar = req.query.forzar === "1";
    const ahora = String(req.query.fecha || "").trim() || ahoraEc();
    try {
      if (!empresaId) return res.status(400).json({ error: "Elige la empresa" });
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(ahora) || Number.isNaN(msEc(ahora))) return res.status(400).json({ error: "La fecha y hora del reporte no es válida (usa AAAA-MM-DD HH:MM)" });
      if (msEc(ahora) > Date.now() + 15 * 60e3) return res.status(400).json({ error: "La fecha y hora del reporte está en el futuro" });
      if (enCurso.has(empresaId)) return res.status(409).json({ error: "Hay otra carga en curso para esta empresa. Espera a que termine." });
      const { columnas, filas } = leerCsv((await leerCuerpo(req)).toString("utf8"));
      const falt = COLUMNAS_TAREAS.filter((c) => !columnas.includes(c));
      if (falt.length) return res.status(400).json({ error: "No parece el reporte de tareas de Pilot. Faltan las columnas: " + falt.join(", ") });
      if (!filas.length) return res.status(400).json({ error: "El reporte no trae tareas" });
      const { data: emp } = await admin.from("empresas").select("id,nombre").eq("id", empresaId).maybeSingle();
      if (!emp) return res.status(404).json({ error: "Empresa no encontrada" });
      const { data: ult } = await admin.from("cargas_crm").select("id,validacion").eq("empresa_id", empresaId).eq("estado", "completa").order("creado_el", { ascending: false }).limit(1);
      if (!ult?.length) return res.status(400).json({ error: "Primero carga los datos del CRM (archivo .json.gz); la agenda se agrega sobre esa cartera." });
      const previo = ult[0].validacion?.tareas_corte;
      const advertencias = [];
      if (previo && msEc(ahora) < msEc(previo)) {
        const msg = `Este reporte (${ahora}) es anterior a la agenda ya cargada (${previo}). Cargarlo dejaría la agenda más vieja.`;
        if (!forzar) return res.status(400).json({ error: msg, puede_forzar: true });
        advertencias.push(msg + " (forzado)");
      }
      if (Date.now() - msEc(ahora) > 36 * 3600e3) advertencias.push(`La fecha indicada (${ahora}) tiene más de 36 horas: revisa que sea la hora real de descarga.`);
      const abiertos = [];
      for (let desde = 0; ; desde += 1000) {
        const { data, error } = await admin.from("leads").select("lead_id,cliente,asesor_crm").eq("empresa_id", empresaId).eq("abierto", true).order("lead_id").range(desde, desde + 999);
        if (error) throw error;
        for (const r of data || []) abiertos.push({ id: r.lead_id, cliente: r.cliente, asesor: r.asesor_crm });
        if (!data || data.length < 1000) break;
      }
      const { salida, usuarios, resumen } = cruzarTareas(filas, abiertos, ahora);
      const asesores = new Set(abiertos.map((l) => l.asesor));
      const { m: perfiles } = await mapaPerfiles(empresaId);
      const porUsuario = usuarios.map((u) => ({ nombre: u, tareas: filas.filter((f) => f.assigned_user_name === u).length, leads_abiertos: abiertos.filter((l) => l.asesor === u).length, vinculado: perfiles.has(norm(u)) }));
      for (const u of porUsuario) {
        if (!asesores.has(u.nombre)) advertencias.push(`El usuario «${u.nombre}» del reporte no coincide con ningún vendedor del CRM cargado: sus tareas no se usaron.`);
        else if (!u.vinculado) advertencias.push(`«${u.nombre}» no está vinculado a un usuario del copiloto: su agenda se guarda, pero ningún usuario la verá hasta vincularlo.`);
      }
      if (resumen.sin_asignar) advertencias.push(`${resumen.sin_asignar} tareas no se pudieron asignar con certeza a un lead (nombre repetido o cliente sin lead abierto); no se adivinan.`);
      if (resumen.invalidas) advertencias.push(`${resumen.invalidas} tareas con fecha inválida se descartaron.`);
      const vals = [...salida.values()];
      const info = {
        empresa: emp.nombre, agenda_al: ahora, ...resumen, usuarios: porUsuario, leads_con_agenda: salida.size,
        con_tarea_futura: vals.filter((t) => t.n > 0).length, sin_tarea_futura: vals.filter((t) => !t.n).length, con_vencidas: vals.filter((t) => t.v > 0).length, con_cita: vals.filter((t) => t.c).length, advertencias,
      };
      if (simular) return res.json({ simulacion: true, ...info });
      if (!salida.size) return res.status(400).json({ error: "Ningún vendedor del reporte coincide con los del CRM cargado. Revisa los nombres.", ...info });

      enCurso.add(empresaId);
      try {
        const ids = [...salida.keys()];
        let hechos = 0;
        for (const tanda of trozos(ids, TANDA_IDS)) {
          const { data, error } = await admin.from("leads").select("lead_id,senales").eq("empresa_id", empresaId).in("lead_id", tanda);
          if (error) throw error;
          const porId = new Map((data || []).map((r) => [r.lead_id, r.senales || {}]));
          for (const grupo of trozos(tanda.filter((i) => porId.has(i)), 12)) {
            await Promise.all(grupo.map(async (id) => {
              const sen = porId.get(id);
              const { error: eu } = await admin.from("leads").update({ senales: { ...sen, ind: { ...(sen.ind || {}), t: salida.get(id) } } }).eq("empresa_id", empresaId).eq("lead_id", id);
              if (eu) throw eu;
              hechos++;
            }));
          }
        }
        const v = { ...(ult[0].validacion || {}), tareas_corte: ahora, tareas_resumen: resumen };
        const { error: ev } = await admin.from("cargas_crm").update({ validacion: v }).eq("id", ult[0].id);
        if (ev) throw ev;
        invalidar?.();
        res.json({ simulacion: false, ok: true, actualizados: hechos, ...info });
      } finally { enCurso.delete(empresaId); }
    } catch (e) { if (e?.http) return res.status(e.http).json({ error: e.message }); falla(res, e, "No se pudo cargar la agenda. Revisa el archivo e inténtalo de nuevo."); }
  });

  // Revisar (simular=1) o cargar el archivo. Cuerpo: el .json.gz tal cual. Parámetros: empresa_id, crm_tipo, simular, forzar.
  app.post("/api/admin/crm/cargar", ...A, async (req, res) => {
    const empresaId = String(req.query.empresa_id || "");
    const crmElegido = String(req.query.crm_tipo || "");
    const simular = req.query.simular !== "0";
    const forzar = req.query.forzar === "1";
    try {
      if (!empresaId) return res.status(400).json({ error: "Elige la empresa" });
      if (!CRMS[crmElegido]) return res.status(400).json({ error: "Elige el CRM de esta empresa" });
      if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "Falta el archivo" });
      const lec = leerArchivo(req.body);
      if (!lec.ok) return res.status(400).json({ error: lec.error });
      const d = lec.datos;
      if (d.crm_tipo !== crmElegido) return res.status(400).json({ error: `El archivo es de ${CRMS[d.crm_tipo].nombre} y elegiste ${CRMS[crmElegido].nombre}. Revisa el CRM seleccionado.` });
      const { data: emp } = await admin.from("empresas").select("id,nombre,crm_tipo").eq("id", empresaId).maybeSingle();
      if (!emp) return res.status(404).json({ error: "Empresa no encontrada" });
      if (emp.crm_tipo && emp.crm_tipo !== crmElegido) return res.status(400).json({ error: `Esta empresa usa ${CRMS[emp.crm_tipo]?.nombre || emp.crm_tipo}. Si cambió de CRM, edita el CRM de la empresa antes de cargar.` });

      const advertencias = [];
      const { data: ultima } = await admin.from("cargas_crm").select("corte,creado_el,validacion").eq("empresa_id", empresaId).eq("estado", "completa").order("creado_el", { ascending: false }).limit(1);
      const corteNuevo = new Date(fecha(d.corte));
      if (ultima?.[0]?.corte && corteNuevo < new Date(ultima[0].corte)) {
        const msg = `El corte de este archivo (${d.corte}) es anterior al de la última carga. Cargarlo dejaría datos más viejos.`;
        if (!forzar) return res.status(400).json({ error: msg, puede_forzar: true });
        advertencias.push(msg + " (forzado)");
      }
      const { m: perfilPorNombre } = await mapaPerfiles(empresaId);
      const existentes = await todosLosIds(empresaId);
      const filasProbe = d.leads.map((l) => filaLead(l, { empresaId, cargaId: null, perfilPorNombre })).filter(Boolean);
      const invalidas = d.leads.length - filasProbe.length;
      const porNivel = { Alta: 0, Media: 0, Baja: 0, "Sin evaluar": 0 };
      let abiertos = 0, nuevos = 0, conGest = 0;
      for (const f of filasProbe) { porNivel[f.nivel]++; if (f.abierto) abiertos++; if (!existentes.has(f.lead_id)) nuevos++; }
      for (const l of d.leads) if (l.gestiones?.length) conGest++;
      const vend = (d.parametros?.vendedores || []).map((n) => ({ nombre: n, vinculado: perfilPorNombre.has(norm(n)), leads: filasProbe.filter((f) => f.asesor_crm === n).length }));
      for (const v of vend) if (!v.vinculado) advertencias.push(`El vendedor «${v.nombre}» del CRM no está vinculado a un usuario del copiloto: sus ${v.leads} leads no aparecerán en ninguna cartera hasta que lo vincules.`);
      if (invalidas) advertencias.push(`${invalidas} registros sin ID se descartaron.`);
      const resumen = {
        empresa: emp.nombre, crm: CRMS[d.crm_tipo].nombre, corte: d.corte, generado: d.generado, fuentes: d.fuentes,
        leads: filasProbe.length, abiertos, nuevos, actualizados: filasProbe.length - nuevos, con_gestiones: conGest, por_nivel: porNivel,
        validacion: d.validacion || null, tareas_corte: d.tareas_corte || null, tareas_resumen: d.tareas_resumen || null, vendedores: vend, advertencias,
      };
      if (simular) return res.json({ simulacion: true, ...resumen });

      if (enCurso.has(empresaId)) return res.status(409).json({ error: "Ya hay una carga en curso para esta empresa. Espera a que termine." });
      enCurso.add(empresaId);
      let cargaId = null;
      try {
        const { data: c, error: e0 } = await admin.from("cargas_crm").insert({
          empresa_id: empresaId, crm_tipo: d.crm_tipo, archivos: (d.fuentes || []).join(", ").slice(0, 400), corte: corteNuevo.toISOString(),
          estado: "en_proceso", subido_por: req.perfil.id, validacion: d.validacion ? { ...d.validacion, ...(d.tareas_corte ? { tareas_corte: String(d.tareas_corte).slice(0, 16) } : ultima?.[0]?.validacion?.tareas_corte ? { tareas_corte: ultima[0].validacion.tareas_corte, tareas_resumen: ultima[0].validacion.tareas_resumen || null } : {}) } : null,
        }).select("id").single();
        if (e0) throw e0;
        cargaId = c.id;
      } catch (e) { enCurso.delete(empresaId); throw e; }
      // La carga sigue en segundo plano (evita el tiempo límite de la solicitud); el panel consulta el estado en el historial.
      res.status(202).json({ simulacion: false, en_proceso: true, carga_id: cargaId, ...resumen });
      try {
        const filas = d.leads.map((l) => filaLead(l, { empresaId, cargaId, perfilPorNombre })).filter(Boolean);
        const porId = new Map(d.leads.map((l) => [String(l.id), l]));
        let gestionesGuardadas = 0;
        for (const tanda of trozos(filas, TANDA_LEADS)) {
          // si el archivo no trae agenda, se conserva la que ya estaba cargada (se actualiza aparte, con el reporte de tareas)
          if (!d.tareas_corte) {
            const prev = new Map();
            for (const ids of trozos(tanda.map((f) => f.lead_id), TANDA_IDS)) {
              const { data: pv } = await admin.from("leads").select("lead_id,senales").eq("empresa_id", empresaId).in("lead_id", ids);
              for (const r of pv || []) if (r.senales?.ind?.t) prev.set(r.lead_id, r.senales.ind.t);
            }
            for (const f of tanda) { const t = prev.get(f.lead_id); if (t && !f.senales.ind?.t) f.senales.ind = { ...(f.senales.ind || {}), t }; }
          }
          const { error } = await admin.from("leads").upsert(tanda, { onConflict: "empresa_id,lead_id" });
          if (error) throw error;
          // gestiones: lo último que trae el archivo reemplaza lo anterior de esos leads (así no se duplican)
          for (const ids of trozos(tanda.map((f) => f.lead_id), TANDA_IDS)) {
            const { error: ed } = await admin.from("lead_gestiones").delete().eq("empresa_id", empresaId).in("lead_id", ids);
            if (ed) throw ed;
          }
          const gs = tanda.flatMap((f) => filasGestiones(porId.get(f.lead_id), empresaId));
          for (const g of trozos(gs, TANDA_GESTIONES)) {
            const { error: eg } = await admin.from("lead_gestiones").insert(g);
            if (eg) throw eg;
            gestionesGuardadas += g.length;
          }
        }
        await admin.from("cargas_crm").update({
          estado: "completa", leads_total: filas.length, leads_nuevos: nuevos, leads_actualizados: filas.length - nuevos, gestiones_guardadas: gestionesGuardadas,
        }).eq("id", cargaId);
        if (!emp.crm_tipo) await admin.from("empresas").update({ crm_tipo: crmElegido }).eq("id", empresaId);
        invalidar?.();
      } catch (e) {
        console.error("carga CRM:", e?.message || e);
        await admin.from("cargas_crm").update({ estado: "error" }).eq("id", cargaId);
      } finally { enCurso.delete(empresaId); }
    } catch (e) { falla(res, e, "No se pudo cargar el archivo. Revisa el formato e inténtalo de nuevo."); }
  });
}
