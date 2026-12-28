// Agenda: próxima tarea de cada lead (reporte de tareas pendientes del CRM) frente al plazo máximo según el nivel.
// Plazo = días máximos entre el reporte y la próxima tarea, por nivel de probabilidad (definidos por la gerencia).
export const PLAZOS = { Alta: 3, Media: 5, Baja: 10, "Sin evaluar": 15 };
export const GRUPOS = { cita: "cita en el concesionario", llamada: "llamada", mensaje: "mensaje (WhatsApp, SMS o correo)" };

const ecMs = (s) => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(s || "")) ? new Date(String(s).replace(" ", "T") + ":00-05:00").getTime() : null);
const diaEc = (ms) => Math.floor((ms - 5 * 3600e3) / 864e5);

// t = senales.ind.t del lead; nivel = nivel del sistema; refMs = momento del reporte de tareas.
// estado: sin_dato | sin_tarea | solo_vencidas | fuera_plazo | ok | no_concluyente
export function evaluarAgenda(t, nivel, refMs, abierto = true) {
  if (!abierto) return { estado: "cerrado" };
  if (!t || typeof t !== "object") return { estado: "sin_dato" };
  const plazo = PLAZOS[nivel] ?? PLAZOS["Sin evaluar"];
  const fMs = ecMs(t.f), vfMs = ecMs(t.vf), cMs = ecMs(t.c);
  const vencTxt = (() => { if (!vfMs) return null; const d = diaEc(refMs) - diaEc(vfMs); const hm = String(t.vf).slice(11, 16); return d <= 0 ? `hoy a las ${hm}` : d === 1 ? `ayer a las ${hm}` : `hace ${d} días`; })();
  const base = { plazo, vencida_txt: vencTxt, grupo: t.g || null, tipo: t.tp || null, vencidas: t.v || 0, cita_ms: cMs, tiene_cita: !!cMs, n_futuras: t.n || 0 };
  if (!fMs) {
    if (t.dud) return { ...base, estado: "no_concluyente" };
    return { ...base, estado: base.vencidas ? "solo_vencidas" : "sin_tarea", vencida_desde_dias: vfMs ? diaEc(refMs) - diaEc(vfMs) : null };
  }
  const dias = diaEc(fMs) - diaEc(refMs);
  return { ...base, estado: dias > plazo ? "fuera_plazo" : "ok", en_dias: Math.max(dias, 0), f_ms: fMs, exceso: dias > plazo ? dias - plazo : 0, vencida_desde_dias: vfMs ? diaEc(refMs) - diaEc(vfMs) : null };
}

export const fechaAg = (ms) => new Intl.DateTimeFormat("es-EC", { timeZone: "America/Guayaquil", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));

// Texto para el modelo (modo lead:).
export function textoAgenda(ev, tcTxt) {
  const ref = tcTxt ? ` (agenda al ${tcTxt})` : "";
  const reg = `plazo máximo para el nivel: ${ev.plazo} días`;
  switch (ev.estado) {
    case "sin_dato": return "AGENDA: el reporte de tareas no está cargado; no digas nada sobre tareas agendadas.";
    case "cerrado": return "";
    case "no_concluyente": return `AGENDA${ref}: no se pudo ubicar con certeza la tarea de este cliente (nombre repetido en varios leads). No afirmes que tiene o no tarea agendada.`;
    case "sin_tarea": return `AGENDA${ref}: SIN TAREA AGENDADA (${reg}). Es una alerta: el siguiente paso debe incluir agendar algo.`;
    case "solo_vencidas": return `AGENDA${ref}: SOLO TIENE TAREAS VENCIDAS (${ev.vencidas}${ev.vencida_txt ? `, la más antigua venció ${ev.vencida_txt}` : ""}) y ninguna futura (${reg}). Es una alerta: hay que ejecutar o reagendar.`;
    case "fuera_plazo": return `AGENDA${ref}: próxima tarea = ${GRUPOS[ev.grupo] || "tarea"} (${ev.tipo || "—"}) el ${fechaAg(ev.f_ms)}, ${ev.en_dias === 0 ? "hoy" : ev.en_dias === 1 ? "en 1 día" : `en ${ev.en_dias} días`}; ${reg}: FUERA DE PLAZO por ${ev.exceso} días. ${ev.tiene_cita ? "" : "No hay cita en el concesionario agendada."}`;
    default: return `AGENDA${ref}: próxima tarea = ${GRUPOS[ev.grupo] || "tarea"} (${ev.tipo || "—"}) el ${fechaAg(ev.f_ms)}, ${ev.en_dias === 0 ? "hoy" : ev.en_dias === 1 ? "en 1 día" : `en ${ev.en_dias} días`}; ${reg}: dentro de plazo. ${ev.tiene_cita ? `Cita en el concesionario: ${fechaAg(ev.cita_ms)}.` : "No hay cita en el concesionario agendada."}${ev.vencidas ? ` Además tiene ${ev.vencidas} tarea(s) vencida(s)${ev.vencida_txt ? ` (la más antigua venció ${ev.vencida_txt})` : ""}.` : ""}`;
  }
}

// ---------- carga directa del reporte de tareas (se procesa en el servidor, sin Python) ----------
export const GRUPO_TAREA = { "cliente visita salon": "cita", "visitar al cliente": "cita", llamar: "llamada", "primer contacto": "llamada", "enviar whatsapp": "mensaje", "enviar sms": "mensaje", "enviar email": "mensaje" };
export const COLUMNAS_TAREAS = ["prospect_fullname", "assigned_user_name", "task_type_name", "task_duedate_dt"];

// CSV con comillas (RFC 4180 básico). Devuelve filas como objetos según el encabezado.
export function leerCsv(texto) {
  const t = String(texto || "").replace(/^\uFEFF/, "");
  const filas = []; let f = [], c = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { f.push(c); c = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; f.push(c); c = ""; if (f.length > 1 || f[0] !== "") filas.push(f); f = []; }
    else c += ch;
  }
  if (c !== "" || f.length) { f.push(c); filas.push(f); }
  if (!filas.length) return { columnas: [], filas: [] };
  const columnas = filas[0].map((x) => x.trim());
  return { columnas, filas: filas.slice(1).map((r) => Object.fromEntries(columnas.map((k, i) => [k, (r[i] ?? "").trim()]))) };
}

// Mismo criterio que el adaptador: nombre sin tildes, mayúsculas, solo letras, palabras ordenadas
export const claveNombre = (s) => String(s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z ]/g, " ").split(/\s+/).filter(Boolean).sort().join(" ");

// leads = leads ABIERTOS [{ id, cliente, asesor }]; ahora = "AAAA-MM-DD HH:MM" (hora de Ecuador). El reporte no trae el Lead ID:
// se cruza por nombre + vendedor y una tarea solo se asigna si la coincidencia es única (no se adivina).
export function cruzarTareas(filasTareas, leads, ahora) {
  const ahoraMs = ecMs(ahora);
  const porNombre = new Map();
  for (const l of leads) { const k = claveNombre(l.cliente); (porNombre.get(k) || porNombre.set(k, []).get(k)).push({ ...l, k }); }
  const usuarios = new Set(), sinAsignar = new Set(), asig = new Map(); let ok = 0, invalidas = 0;
  for (const r of filasTareas) {
    const ms = ecMs(String(r.task_duedate_dt || "").replace("T", " ").slice(0, 16));
    if (!ms) { invalidas++; continue; }
    const user = r.assigned_user_name || ""; usuarios.add(user);
    const k = claveNombre(r.prospect_fullname), cand = porNombre.get(k) || [];
    const mismo = cand.filter((l) => (l.asesor || "") === user);
    let lead = null, q = null;
    if (mismo.length === 1) { lead = mismo[0]; q = "a"; } else if (!mismo.length && cand.length === 1) { lead = cand[0]; q = "n"; }
    if (!lead) { sinAsignar.add(k); continue; }
    ok++;
    const tipo = String(r.task_type_name || "").trim();
    (asig.get(lead.id) || asig.set(lead.id, []).get(lead.id)).push({ ms, g: GRUPO_TAREA[tipo.toLowerCase()] || "llamada", tp: tipo.slice(0, 40), q });
  }
  const fm = (ms) => new Date(ms - 5 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
  const salida = new Map();
  for (const l of leads) {
    if (!usuarios.has(l.asesor || "")) continue; // solo se evalúa a quienes aparecen en el reporte
    const ts = (asig.get(l.id) || []).sort((a, b) => a.ms - b.ms);
    const fut = ts.filter((t) => t.ms >= ahoraMs), ven = ts.filter((t) => t.ms < ahoraMs), citas = fut.filter((t) => t.g === "cita");
    salida.set(l.id, { n: fut.length, v: ven.length, f: fut[0] ? fm(fut[0].ms) : null, g: fut[0]?.g || null, tp: fut[0]?.tp || null, vf: ven[0] ? fm(ven[0].ms) : null, c: citas[0] ? fm(citas[0].ms) : null,
      q: ts.length ? (ts.some((t) => t.q === "n") ? "n" : "a") : null, dud: !ts.length && sinAsignar.has(claveNombre(l.cliente)) ? 1 : 0 });
  }
  return { salida, usuarios: [...usuarios], resumen: { tareas: filasTareas.length, asignadas: ok, sin_asignar: filasTareas.length - ok - invalidas, invalidas } };
}
