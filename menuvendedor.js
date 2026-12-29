// Menú cerrado del vendedor: «lead:» solo muestra 5 listas fijas de su propia cartera. Las listas las calcula el servidor (sin modelo):
// mismo resultado para todos, sin costo por consulta y sin posibilidad de preguntar otras cosas del CRM. El detalle de un cliente se pide con «lead: ID».
import { cargarCartera, agDe } from "./crmchat.js";
import { MARCA_MENU_V, PREGUNTAS_V } from "./lead.js";
import { fechaAg } from "./agenda.js";

const TZ = "America/Guayaquil";
const diaEc = (ms) => Math.floor((ms - 5 * 3600e3) / 864e5);
const fechaCorta = (iso) => (iso ? new Intl.DateTimeFormat("es-EC", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "—");
const RANGO = { Alta: 0, Media: 1, Baja: 2, "Sin evaluar": 3 };
const MAX = 10;

export const textoMenuV = () =>
  `${MARCA_MENU_V} — escribe el número (1 a ${PREGUNTAS_V.length}):\n` + PREGUNTAS_V.map(([t], i) => `${i + 1}. ${t}`).join("\n") +
  "\n\nPara analizar un cliente: lead: ID  ·  lead: Nombre del cliente  (puedes agregar una novedad: lead: 11741 - dice que ya vio otro auto).";

const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;
function hace(d) { return d == null ? "sin gestiones" : d <= 0 ? "hoy" : d === 1 ? "ayer" : `hace ${d} días`; }

function agendaTxt(a) {
  switch (a.estado) {
    case "sin_tarea": return "SIN TAREA agendada ⚠️";
    case "solo_vencidas": return `SOLO TAREAS VENCIDAS${a.venc_tipo ? ` (${a.venc_tipo})` : ""}${a.vencida_txt ? `, la más antigua venció ${a.vencida_txt}` : ""} ⚠️`;
    case "fuera_plazo": return `próxima tarea ${a.tipo || "—"} el ${fechaAg(a.f_ms)}, en ${a.en_dias} días (plazo ${a.plazo}) ⚠️`;
    case "ok": return `próxima tarea ${a.tipo || "—"} el ${fechaAg(a.f_ms)}${a.en_dias ? `, en ${a.en_dias} d` : ", hoy"}${a.tiene_cita ? "" : "; sin cita agendada"}`;
    default: return null;
  }
}
const malAgenda = (a) => a.estado === "sin_tarea" || a.estado === "solo_vencidas" || a.estado === "fuera_plazo";

const accionFuera = (a) => (a.grupo === "mensaje" ? `cambia el mensaje por una llamada o una cita dentro de ${a.plazo} días` : `adelanta la ${a.grupo === "cita" ? "cita" : "llamada"}: el plazo máximo es ${a.plazo} días`);
function accion(x, a) {
  if (a.estado === "sin_tarea" || a.estado === "solo_vencidas") return `agenda hoy una tarea dentro de ${a.plazo} días (mejor una cita en el concesionario o una llamada)`;
  if (a.estado === "fuera_plazo") return accionFuera(a);
  if (x.nc >= 3) return "no contesta con frecuencia: cambia de canal y escríbele con un motivo nuevo";
  if (x.vis > 0 && x.ppto === 0) return "lleva el presupuesto listo y propón la cita para entregarlo";
  if (x.vis === 0) return "consigue la primera visita con una cita concreta";
  if (x.vis === 1) return "propón la segunda visita";
  return "pide la decisión con una fecha concreta";
}

function lineas(rows, ctx, accionDe) {
  return rows.flatMap((x, i) => {
    const a = agDe(x, ctx);
    const ag = agendaTxt(a);
    const prod = (String(x.producto || "").replace(/\s*\(.*$/, "").slice(0, 34).trim()) || "sin modelo";
    return [
      `${i + 1}. ${x.id} · ${x.cliente || "sin nombre"} · ${prod} · ${x.nivel} (${x.score} pts) · ${plural(x.vis, "visita", "visitas")}${x.vor ? " (por origen, sin tarea de visita)" : ""}${x.vnc ? ", 1 visita sin confirmar" : ""}, ${plural(x.ppto, "presupuesto", "presupuestos")}${x.pvc > 0 ? " (el cliente lo abrió)" : ""} · última gestión ${hace(x._hoy)}`,
      `   ${ag ? `Agenda: ${ag}. ` : ""}→ ${accionDe(x, a)}`,
    ];
  });
}

// Cada lista: { titulo, filtrar, ordenar, max, accion }. Todas sobre leads abiertos propios.
const LISTAS = [
  { // 1
    filtrar: (x) => x.nivel === "Alta" || x.nivel === "Media",
    alertas: (x, a) => (malAgenda(a) ? 1 : 0) + (x.vis > 0 && x.ppto === 0 ? 1 : 0) + (x._hoy == null || x._hoy > 5 ? 1 : 0),
    max: 5, accion: accion,
    nota: "Ordenados por nivel de probabilidad y por lo que les falta hacer hoy (agenda mal puesta, visita sin presupuesto, días sin gestión).",
  },
  { // 2
    filtrar: (x) => x.vis > 0 && x.ppto === 0,
    accion: () => "prepara el presupuesto y entrégalo en la próxima visita (con visita y presupuesto se cierra mucho más que con visita sola)",
    nota: "Con visita y sin presupuesto registrado. Ordenados por nivel y por número de visitas.",
    orden2: (x) => -x.vis,
  },
  { // 3
    filtrar: (x) => x.vis === 1 && (x._hoy == null || x._hoy > 5),
    accion: () => "escríbele o llámalo hoy y propón la segunda visita (con 2 o más visitas se cierra mucho más)",
    nota: "Una sola visita y más de 5 días sin gestión. Ordenados por nivel y por días sin gestión.",
    orden2: (x) => -(x._hoy ?? 9999),
  },
  { // 4
    requiereAgenda: true,
    filtrar: (x, a) => (x.nivel === "Alta" || x.nivel === "Media") && (malAgenda(a) || (a.estado === "ok" && a.grupo === "mensaje" && !a.tiene_cita)),
    accion: (x, a) => (a.estado === "sin_tarea" || a.estado === "solo_vencidas" ? `ejecuta o reagenda hoy; deja la próxima tarea dentro de ${a.plazo} días` : a.estado === "fuera_plazo" ? accionFuera(a) : "cambia el mensaje por una llamada o por una cita en el concesionario"),
    nota: "Solo Alta y Media. El copiloto no cambia el CRM: la tarea se cambia en Pilot.",
    orden2: (x, a) => (a.estado === "sin_tarea" || a.estado === "solo_vencidas" ? 0 : a.estado === "fuera_plazo" ? 1 : 2),
  },
  { // 5
    filtrar: (x) => (x.nivel === "Alta" || x.nivel === "Media") && !/base de clientes/i.test(x.origen) && ((x._hoy != null && x._hoy > 30) || x.nc >= 3),
    accion: (x) => (x.nc >= 3 ? `no contestó ${x.nc} veces: cambia de canal y escríbele con un motivo nuevo` : "reactívalo con un motivo nuevo (promoción, novedad del modelo, facilidad de pago)"),
    nota: "Alta o Media con más de 30 días sin gestión o con 3 o más «no contesta». Ordenados por nivel y por días sin gestión.",
    orden2: (x) => -(x._hoy ?? 9999),
  },
];

// Devuelve { reply, total } o { directo }.
export async function listaVendedor({ admin, perfil, empresaId, carga, n }) {
  const L = LISTAS[n - 1];
  if (!L) return { reply: textoMenuV(), total: null };
  const todas = await cargarCartera(admin, empresaId, carga);
  const tc = carga.validacion?.tareas_corte;
  const tareasMs = tc ? new Date(String(tc).replace(" ", "T") + ":00-05:00").getTime() : null;
  const corteDia = diaEc(new Date(carga.corte).getTime()), hoyDia = diaEc(Date.now());
  const ctx = { tareasMs };
  const propias = todas.filter((x) => x.perfil === perfil.id && x.abierto && !x.ganado);
  if (!propias.length) return { reply: "No tienes leads abiertos vinculados a tu usuario. Pídele al administrador que vincule tu nombre del CRM con tu usuario.", total: 0 };
  for (const x of propias) x._hoy = x.dias == null ? null : x.dias + Math.max(0, hoyDia - corteDia);
  if (L.requiereAgenda && !tareasMs) return { reply: `${MARCA_MENU_V} · ${PREGUNTAS_V[n - 1][0]}\n\nTodavía no está cargado el reporte de tareas (agenda), así que no puedo calcular esta lista. Avísale al administrador.`, total: null };

  const cand = propias.filter((x) => L.filtrar(x, agDe(x, ctx)));
  cand.sort((p, q) => {
    const ap = agDe(p, ctx), aq = agDe(q, ctx);
    return (RANGO[p.nivel] - RANGO[q.nivel]) || (L.alertas ? L.alertas(q, aq) - L.alertas(p, ap) : 0) || (L.orden2 ? L.orden2(p, ap) - L.orden2(q, aq) : 0) || (q.score - p.score);
  });
  const max = L.max || MAX;
  const filas = cand.slice(0, max);
  const t = PREGUNTAS_V[n - 1][0];
  const head = !cand.length ? `${MARCA_MENU_V} · ${n}. ${t}\n\n✅ No tienes clientes en esta lista.` :
    `${MARCA_MENU_V} · ${n}. ${t}\n${cand.length === 1 ? "1 cliente" : `${cand.length} clientes`}${cand.length > max ? `; te muestro los ${max} primeros` : ""}. ${L.nota}\n\n` + lineas(filas, ctx, L.accion).join("\n");
  const pie = `\n\nPara el detalle y el WhatsApp de uno: lead: ID (ej. lead: ${filas[0]?.id || "11741"}). Otra lista: escribe su número (1 a ${PREGUNTAS_V.length}).` +
    `\nDatos del CRM al corte del ${fechaCorta(carga.corte)}${tareasMs ? `; agenda al ${fechaAg(tareasMs)}` : "; agenda sin cargar"}. Los días sin gestión se cuentan hasta hoy: si ya lo gestionaste después del corte, confírmalo en el CRM.`;
  return { reply: head + pie, total: cand.length };
}
