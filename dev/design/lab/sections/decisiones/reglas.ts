/* La guía: siete preguntas, y una lista de reglas que se leen de arriba abajo. Gana la primera que encaja. */

export type Lugar = "conversacion" | "aviso" | "dialogo" | "menu" | "popover" | "panel" | "pestana" | "pagina" | "sitio";

export interface Respuestas {
  origen: "tu" | "agente" | "app";
  sigue: "si" | "no";
  detras: "si" | "no";
  vuelve: "no" | "abierto" | "lugar";
  texto: "si" | "no";
  tamano: "linea" | "opciones" | "controles" | "formulario" | "largo";
  frecuencia: "raro" | "diario" | "constante";
}
export type Clave = keyof Respuestas;

export const PREGUNTAS: { id: Clave; q: string; corta: string; opciones: { id: string; label: string }[] }[] = [
  { id: "origen", q: "¿Quién lo empieza?", corta: "quién lo empieza", opciones: [{ id: "tu", label: "Tú" }, { id: "agente", label: "Un agente" }, { id: "app", label: "La app avisa" }] },
  { id: "sigue", q: "¿Puede seguir algo antes de que respondas?", corta: "si algo puede seguir antes", opciones: [{ id: "si", label: "Sí" }, { id: "no", label: "No, todo espera" }] },
  { id: "detras", q: "¿Necesitas ver lo que hay detrás?", corta: "si necesitas ver lo de detrás", opciones: [{ id: "si", label: "Sí" }, { id: "no", label: "No" }] },
  { id: "vuelve", q: "¿Vuelves a ello o lo dejas abierto?", corta: "si vuelves a ello", opciones: [{ id: "no", label: "Lo uso y se va" }, { id: "abierto", label: "Lo dejo abierto" }, { id: "lugar", label: "Es un sitio fijo" }] },
  { id: "texto", q: "¿Guarda texto que duela perder?", corta: "si guarda texto tuyo", opciones: [{ id: "no", label: "No" }, { id: "si", label: "Sí" }] },
  { id: "tamano", q: "¿Cuánto ocupa?", corta: "cuánto ocupa", opciones: [{ id: "linea", label: "Una línea" }, { id: "opciones", label: "Una lista" }, { id: "controles", label: "Pocos controles" }, { id: "formulario", label: "Un formulario" }, { id: "largo", label: "Es largo" }] },
  { id: "frecuencia", q: "¿Cada cuánto?", corta: "cada cuánto se usa", opciones: [{ id: "raro", label: "Rara vez" }, { id: "diario", label: "A diario" }, { id: "constante", label: "Todo el tiempo" }] },
];

export const LUGARES: Record<Lugar, { nombre: string; en: string; cambia: string; que: string }> = {
  conversacion: { nombre: "En la conversación", en: "Inline card", cambia: "pasa a la conversación", que: "Una tarjeta dentro del chat, en el punto donde surgió." },
  aviso: { nombre: "Aviso", en: "Toast", cambia: "cambia a un aviso", que: "Una nota en la esquina que se va sola." },
  dialogo: { nombre: "Diálogo", en: "Modal dialog", cambia: "cambia a un diálogo", que: "Una ventana encima de todo. Lo de detrás queda apagado hasta que la cierras." },
  menu: { nombre: "Menú", en: "Menu", cambia: "cambia a un menú", que: "Una lista junto a lo que pulsaste. Eliges uno y se cierra." },
  popover: { nombre: "Popover", en: "Popover", cambia: "cambia a un popover", que: "Una tarjeta pequeña pegada a su botón. Se cierra al pulsar fuera." },
  panel: { nombre: "Panel lateral", en: "Side panel", cambia: "cambia a un panel lateral", que: "Una columna al lado. El chat se estrecha y sigue vivo." },
  pestana: { nombre: "Pestaña", en: "Tab", cambia: "cambia a una pestaña", que: "Un hueco propio en la tira de arriba. Vas y vienes sin perder nada." },
  pagina: { nombre: "Página con migas", en: "Page with breadcrumb", cambia: "cambia a una página", que: "Ocupa todo el centro. Las migas de arriba dicen dónde estás y cómo volver." },
  sitio: { nombre: "En su sitio", en: "Inline edit", cambia: "pasa a su propio sitio", que: "Se cambia o se avisa ahí mismo. No se abre nada." },
};

type Condicion = { [K in Clave]?: Respuestas[K][] };
/** `deciden`: qué señalar cuando la regla es "lo que queda" y no lo dice su condición. */
export interface Regla { id: string; si: Condicion; lugar: Lugar; porque: string; deciden?: Clave[] }

export const REGLAS: Regla[] = [
  { id: "agente", si: { origen: ["agente"], tamano: ["linea", "opciones", "controles", "formulario"] }, lugar: "conversacion", porque: "Lo pide un agente y el motivo está en su chat. Si saliera un diálogo te quitaría el teclado, y con varios agentes a la vez podrías contestarle al que no es." },
  { id: "aviso-que-espera", si: { origen: ["app"], vuelve: ["abierto", "lugar"] }, lugar: "sitio", porque: "Tiene que seguir ahí cuando mires. Una nota que se borra sola no puede cargar con eso, así que va pegado a lo que falló." },
  { id: "aviso", si: { origen: ["app"], sigue: ["si"], tamano: ["linea", "opciones", "controles"] }, lugar: "aviso", porque: "Solo informa y puedes no hacerle caso. Se asoma, no toca el teclado y se va." },
  { id: "bloquea", si: { sigue: ["no"] }, lugar: "dialogo", porque: "Nada puede seguir sin tu respuesta. Es el único caso en que tapar la ventana está pagado: seguir adelante causaría un error o perdería trabajo." },
  { id: "linea", si: { tamano: ["linea"], vuelve: ["no"] }, lugar: "sitio", porque: "Es una sola línea. Abrir algo para tan poco cuesta más que el cambio: se edita donde se lee." },
  { id: "lista", si: { tamano: ["opciones"], vuelve: ["no"] }, lugar: "menu", porque: "Eliges una cosa de una lista y terminaste. El menú nace junto a lo que pulsaste y se cierra al elegir." },
  { id: "destino", si: { vuelve: ["lugar"] }, lugar: "pagina", porque: "Es un sitio al que se va, con sus secciones. Metido en un diálogo sería una app dentro de la app y se olvida cómo volver." },
  { id: "al-lado", si: { detras: ["si"], vuelve: ["abierto"] }, lugar: "panel", porque: "Lo usas mirando el chat y lo dejas abierto. Al lado se ven los dos a la vez; en una pestaña tendrías que recordar uno mientras miras el otro." },
  { id: "alterna", si: { vuelve: ["abierto"] }, lugar: "pestana", porque: "Vuelves a ello, pero no lo miras a la vez que el chat. La pestaña le da toda la anchura y un sitio fijo al que volver." },
  { id: "poco", si: { tamano: ["controles"], texto: ["no"] }, lugar: "popover", porque: "Son dos o tres controles y no hay nada que perder si lo cierras sin querer. Cabe pegado a su botón." },
  { id: "tarea-con-chat", si: { detras: ["si"] }, lugar: "panel", porque: "Lo que necesitas para hacerlo está en el chat. Un diálogo taparía justo lo que tienes que consultar." },
  { id: "largo", si: { tamano: ["largo"] }, lugar: "pagina", porque: "Es largo y pide toda tu atención. Un diálogo lo encerraría en una ventana con su propia barra de desplazamiento." },
  { id: "a-cada-rato", si: { frecuencia: ["constante"] }, lugar: "panel", porque: "Lo haces muchas veces al día. Un diálogo te cobra la interrupción cada vez; un panel se queda abierto." },
  { id: "tarea-corta", si: {}, lugar: "dialogo", porque: "Es una tarea corta, completa en sí misma, poco frecuente y que no necesita nada de lo que tapa. Aquí el diálogo sí se justifica.", deciden: ["detras", "vuelve", "frecuencia"] },
];

/** Lo que hay que cuidar además del lugar. */
export const CUIDADOS: { si: Condicion; en?: Lugar[]; texto: string }[] = [
  { si: { texto: ["si"] }, en: ["dialogo", "popover", "menu"], texto: "Guarda el borrador: ni Escape ni un clic fuera pueden tirar lo escrito." },
  { si: { texto: ["si"] }, en: ["panel", "pestana", "pagina", "conversacion", "sitio"], texto: "Al cerrarlo o cambiar de chat, lo escrito sigue ahí cuando vuelvas." },
  { si: { sigue: ["no"], tamano: ["formulario", "largo"] }, texto: "Bloquea y además es grande. Pártelo: solo la pregunta en el diálogo, lo demás fuera." },
  { si: { sigue: ["no"] }, texto: "El botón dice lo que hace (Delete session) y el foco empieza en el que no rompe nada." },
  { si: { frecuencia: ["constante"] }, texto: "Dale un atajo de teclado y ábrelo sin animación." },
  { si: { origen: ["agente"] }, texto: "Márcalo también en la barra lateral, por si estás en otro chat." },
];

const encaja = (si: Condicion, r: Respuestas) => (Object.keys(si) as Clave[]).every((k) => (si[k] as string[]).includes(r[k]));

export interface Decision { lugar: Lugar; regla: Regla; deciden: Clave[]; cuidados: string[] }
/** Unas respuestas entran, un lugar sale. Sin estado: se puede probar con cualquier cosa. */
export function decidir(r: Respuestas): Decision {
  const regla = REGLAS.find((x) => encaja(x.si, r))!;
  return {
    lugar: regla.lugar,
    regla,
    deciden: regla.deciden ?? (Object.keys(regla.si) as Clave[]),
    cuidados: CUIDADOS.filter((c) => encaja(c.si, r) && (!c.en || c.en.includes(regla.lugar))).map((c) => c.texto),
  };
}

/** Qué respuesta, cambiada sola, daría otro lugar. Una por lugar, la primera que lo consigue. */
export function siCambiaras(r: Respuestas): { clave: Clave; valor: string; lugar: Lugar }[] {
  const ahora = decidir(r).lugar;
  const otros = PREGUNTAS.flatMap((p) => p.opciones.filter((o) => o.id !== r[p.id]).map((o) => ({ clave: p.id, valor: o.id, lugar: decidir({ ...r, [p.id]: o.id } as Respuestas).lugar })));
  return otros.filter((o, i) => o.lugar !== ahora && otros.findIndex((x) => x.lugar === o.lugar) === i);
}
