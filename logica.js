// Cómo se calcula la probabilidad de cierre (nivel Alta / Media / Baja / Sin evaluar).
// Una sola fuente para «lead:» y «crm:»: si se cambian los pesos en el adapter, se actualiza solo aquí.
export function logicaTexto(validacion) {
  const n = validacion?.niveles || {};
  const f = (k) => (n[k] && n[k].total ? `${n[k].ganados} de ${n[k].total} (${Math.round((n[k].ganados / n[k].total) * 100)} %)` : "sin datos");
  return `LÓGICA DE LA PROBABILIDAD DE CIERRE (úsala cuando pregunten por qué un lead es Alta, Media o Baja, o cómo se calcula; explícala en lenguaje simple y sin inventar pesos distintos):
El sistema suma puntos por señales que el vendedor dejó registradas en el CRM. Más puntos = más probabilidad de compra. No es una predicción exacta: sirve para priorizar el tiempo.
Niveles: Alta = 13 puntos o más · Media = 6 a 12 · Baja = 1 a 5 · Sin evaluar = 0 o menos (casi no hay señales registradas).
Puntos:
- Visitas al concesionario (lo que más pesa): 1 visita = 5, 2 visitas = 7, 3 o más = 9. Cuentan las tareas de visita (si el resultado no dice que el cliente no vino), el test drive, una cita efectiva movida a mano, y por regla el origen Showroom, el origen Postventa-Talleres (el cliente está en el taller el día que se crea el lead; visita real) o Web asignado a un vendedor (mínimo 1; si no hay tarea de visita registrada se avisa para confirmarla con el cliente). El paso «Cita efectiva» que el CRM asigna solo al iniciar el proceso NO prueba que el cliente vino: suma solo +2 como «visita sin confirmar» (0 si el último grado es No show). Una visita deducida del texto, sin evento registrado, suma +3 y se marca «verificar». El mismo día cuenta una vez.
- Presupuesto: +3 (se cuentan presupuestos distintos; editar el mismo presupuesto no suma). Si el cliente abrió el presupuesto electrónico: +1 una sola vez (no cuentan las aperturas que hace el propio vendedor justo después de moverlo). Análisis de necesidades: +2.
- Grado de interés del CRM: Hot A +3, Hot B +2, Hot C −1, No show o cita web +1.
- Origen: Referidos +4, Showroom +2, Ferias +1, Web +1.
- Contactos registrados (llamadas, WhatsApp, correos): 1 o 2 = +1; 3 o más = +2.
- Señales en el texto de las gestiones: crédito aprobado +3, reserva o abono +3, negocia precio o bono +2, paso «Negociación» +2, modelo/versión/color definidos +1, crédito en trámite +1, el cliente posterga −2.
- «No contesta»: una vez −1; dos o más −3.
- Inactividad (solo negocios abiertos): 7 a 13 días sin gestión −2; 14 días o más −3. En la prueba con datos reales de oct–dic, los negocios con 14 días o más sin gestión casi no cerraron; el puntaje se recupera apenas el vendedor gestiona.
Urgencia: un lead Alta con más de 7 días sin gestión = «Llamar hoy»; Media con más de 14 días = «Retomar esta semana».
Cómo mejorar un lead: lograr que visite (y una segunda visita), hacer el presupuesto, el análisis de necesidades, registrar los contactos y definir modelo y forma de pago. Si el vendedor no registra lo que hace, el lead se ve peor de lo que es.
Validación con los cierres reales de esta empresa: de los leads que quedaron en Alta compraron ${f("Alta")}; en Media ${f("Media")}; en Baja ${f("Baja")}; en Sin evaluar ${f("Sin evaluar")}${validacion?.auc ? `. Capacidad de ordenar buenos y malos (AUC): ${validacion.auc}` : ""}. Son cifras históricas de los leads ya cerrados.
Límites que debes decir si vienen al caso: el nivel solo ve lo registrado en el CRM (un cliente con muchas gestiones hechas fuera del CRM puede salir bajo); las señales tomadas del texto se marcan «verificar»; un cierre masivo de limpieza no es una pérdida.`;
}

// Desglose exacto del puntaje (misma regla que el motor): sirve para explicar «por qué es Media» sin adivinar.
export function desglose(x) {
  const L = [], add = (t, p) => { if (p) L.push(`${t}: ${p > 0 ? "+" : ""}${p}`); return p; };
  let s = 0;
  s += add(`Visitas (${x.vis})`, x.vis === 0 ? 0 : x.vis === 1 ? 5 : x.vis === 2 ? 7 : 9);
  if (x.vnc) s += add("Visita sin confirmar (solo el paso inicial «Cita efectiva»)", 2);
  if (x.vinf && x.vis === 0) s += add("Visita deducida del texto (verificar)", 3);
  if (x.ppto > 0) s += add(`Presupuesto (${x.ppto} distinto${x.ppto === 1 ? "" : "s"})`, 3);
  if (x.pvc > 0) s += add("El cliente abrió el presupuesto", 1);
  if (x.nec) s += add("Análisis de necesidades", 2);
  const g = x.grado || "";
  s += add(`Grado de interés (${x.grado || "sin dato"})`, g.includes("hot a") ? 3 : g.includes("hot b") ? 2 : g.includes("hot c") ? -1 : g.includes("no show") || g.includes("cita web") ? 1 : 0);
  s += add(`Origen (${x.grp || "—"})`, { REFERIDOS: 4, SHOWROOM: 2, FERIAS: 1, "WEB SITE": 1 }[x.grp] || 0);
  s += add(`Contactos registrados (${x.cont})`, x.cont === 0 ? 0 : x.cont <= 2 ? 1 : 2);
  if (x.cred) s += add("Menciona crédito aprobado (verificar)", 3);
  if (x.reserva) s += add("Menciona reserva o abono (verificar)", 3);
  if (x.regateo) s += add("Negocia precio o bono", 2);
  if (x.negoc) s += add("Paso Negociación", 2);
  if (x.modelo_def) s += add("Modelo/versión/color definidos", 1);
  if (x.tramite) s += add("Crédito en trámite", 1);
  if (x.posterga) s += add("El cliente posterga", -2);
  s += add(`«No contesta» (${x.nc} veces)`, x.nc === 0 ? 0 : x.nc === 1 ? -1 : -3);
  if (x.abierto && x.dias != null) s += add(`Inactividad (${x.dias} días sin gestión)`, x.dias >= 14 ? -3 : x.dias >= 7 ? -2 : 0);
  return { lineas: L, suma: s };
}
