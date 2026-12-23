// Modo "Nota:": validación del formato y bloque "Lo que falta en tu registro".
// El modelo redacta; el servidor verifica que estén el perfil y los 7 datos, y arma la lista de lo que falta
// a partir de la propia tabla, para que el asesor siempre la vea aunque el modelo se salte algo.

// Acepta «Nota:», «Notas:», «Nota del cliente:», «NOTAS DEL CRM:», con espacios, comillas, viñetas o 📝 delante, y dos puntos normales o de ancho completo.
export const ES_NOTA = /^(?:[\s"'“”«»*_#>\-–—•]|📝)*notas?\s*(?:del\s+(?:cliente|crm)\s*)?[:：]/iu;

const DATOS = [
  "Modelo de interés", "Visitas al concesionario", "Tiempo negociando", "Forma de pago", "Score", "Auto usado", "Idea de avalúo",
];

const sinAcentos = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function estadoDe(celda) {
  const c = String(celda || "");
  if (c.includes("✅")) return "ok";
  if (c.includes("❌")) return "falta";
  if (c.includes("⚠")) return "parcial";
  return null;
}

// Lee la tabla y las líneas obligatorias. ok = están las 7 filas con estado, "Completo: X de 7", Crédito F&I, Etapa, Siguiente paso, Cliente y Perfil por completar.
export function validarNota(texto) {
  const t = String(texto || "");
  const filas = [];
  for (let n = 1; n <= 7; n++) {
    const m = t.match(new RegExp("\\|\\s*" + n + "\\s*\\|\\s*([^|\\n]+?)\\s*\\|\\s*([^|\\n]*?)\\s*\\|\\s*([^|\\n]*?)\\s*\\|"));
    if (!m) continue;
    const estado = estadoDe(m[2]);
    if (!estado) continue;
    filas.push({ n, dato: m[1].replace(/\*/g, "").trim() || DATOS[n - 1], estado, texto: m[3].trim() });
  }
  const completo = t.match(/Completo:\s*(\d)\s*de\s*7/i);
  const perfil = t.match(/^\s*Perfil por completar:\s*(.+)$/im);
  const tiene = (re) => re.test(t);
  const ok =
    filas.length === 7 &&
    !!completo &&
    !!perfil &&
    tiene(/Cr[eé]dito F&I:/i) &&
    tiene(/^\s*Etapa:/im) &&
    tiene(/^\s*Siguiente paso:/im) &&
    tiene(/^\s*Cliente:/im);
  return { ok, filas, completos: completo ? parseInt(completo[1]) : null, perfilFalta: perfil ? perfil[1].trim().replace(/\.$/, "") : null };
}

// Lista de lo que no quedó registrado. Sale de la tabla, no de lo que el modelo quiera decir.
export function bloqueFaltantes(chk) {
  if (!chk || chk.filas.length < 7) return "";
  const pend = chk.filas.filter((f) => f.estado !== "ok");
  const perfilPend = chk.perfilFalta && !/^ninguno\b/i.test(sinAcentos(chk.perfilFalta)) ? chk.perfilFalta : null;
  if (!pend.length && !perfilPend) return "Tu registro de este negocio está completo: perfil del cliente y 7 de 7 datos.";
  const l = [];
  l.push(pend.length ? `Lo que falta en tu registro del negocio (${pend.length} de 7 datos sin completar):` : "Lo que falta en tu registro del negocio:");
  for (const f of pend) {
    const det = f.estado === "falta" || /^falta\b/i.test(f.texto) ? "FALTA" : f.texto || "incompleto";
    l.push(`- ${f.n}. ${f.dato}: ${det}`);
  }
  if (perfilPend) l.push(`- Perfil del cliente: ${perfilPend}`);
  l.push("Anótalos en el CRM en tu próximo contacto con el cliente.");
  return l.join("\n");
}

// Elige una respuesta que cumpla el formato. Orden: último mensaje, todo el texto acumulado (cuando el modelo escribió la tabla antes de consultar una herramienta),
// y por último un reintento que reescribe con el formato exacto. Si nada cumple, devuelve lo más completo.
export async function asegurarNota({ ultimo, acumulado, reparar }) {
  for (const [t, via] of [[ultimo, "final"], [acumulado, "acumulado"]]) if (validarNota(t).ok) return { texto: t, via };
  let rep = "";
  try { rep = await reparar(acumulado || ultimo || ""); } catch (e) { console.error("nota reparar:", e?.message || e); }
  if (validarNota(rep).ok) return { texto: rep, via: "reparado" };
  const cand = [rep, acumulado, ultimo].filter(Boolean).sort((a, b) => validarNota(b).filas.length - validarNota(a).filas.length);
  return { texto: cand[0] || "", via: "parcial" };
}

export const INSTRUCCION_REPARAR =
  "Tu respuesta anterior no cumplió el formato del MODO NOTA. Escríbela de nuevo completa, con las mismas notas y sin texto antes ni después del formato: " +
  "Cliente, Perfil por completar, Resumen del negocio, la tabla de los 7 datos con las 7 filas y su estado, Completo: X de 7, Crédito F&I, Etapa, Falta preguntar y Siguiente paso. " +
  "Si las notas no traen un dato, esa fila lleva ❌ y «FALTA»; no omitas ninguna fila.";
