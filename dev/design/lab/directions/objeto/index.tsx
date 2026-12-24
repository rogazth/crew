import type { CSSProperties } from "react";
import type { Direction } from "../../types";
import "./objeto.css";

/** The hub of a cassette: a ring with six teeth pointing in. */
const TEETH = Array.from({ length: 6 }, (_, i) => { const t = (i * Math.PI) / 3; const at = (r: number) => `${(8 + r * Math.sin(t)).toFixed(2)} ${(8 - r * Math.cos(t)).toFixed(2)}`; return `M${at(5.8)}L${at(2.9)}`; }).join("");
const Working = ({ size = 14 }: { size?: number }) => <svg className="ob-reel" viewBox="0 0 16 16" style={{ "--s": `${size}px` } as CSSProperties} aria-hidden><circle cx="8" cy="8" r="6.6" /><path d={TEETH} /></svg>;
const at = (left: number, r: number) => { const t = ((left - 0.5) * 96 * Math.PI) / 180; return `${(16 + r * Math.sin(t)).toFixed(2)} ${(21 - r * Math.cos(t)).toFixed(2)}`; };
/** An analog meter: the needle falls to the left as the quota runs out. */
const Quota = ({ left, label }: { left: number; label: string }) => (
  <svg className="ob-dial" viewBox="0 0 32 20" role="img" aria-label={`${label}, ${Math.round(left * 100)}% left`} data-low={left < 0.15 || undefined}>
    {[0.4, 0.6, 0.8, 1].map((m) => <path key={m} className="scale" d={`M${at(m, 14)}L${at(m, 16.5)}`} />)}
    <path className="end" d={`M${at(0, 15.2)}A15.2 15.2 0 0 1 ${at(0.2, 15.2)}`} />
    <path className="needle" d={`M${at(left, 3)}L${at(left, 16)}`} />
  </svg>
);

export default {
  id: "objeto",
  name: "Objeto",
  term: "tactile UI, new skeuomorphism, hardware interface",
  line: "La app es un aparato bien hecho: carcasa mate, pantalla empotrada y teclas que bajan 2 px.",
  native: "light",
  layout: "inset",
  thesis:
    "Un buen aparato no necesita instrucciones, porque cada parte está hecha de lo que hace. Aquí pasa igual: la pantalla muestra, las teclas se presionan, las lámparas avisan. El chat vive en una pantalla empotrada y solo tiene texto. Todo lo que se toca es una placa de la carcasa montada encima, con teclas. El naranja aparece en un único sitio: lo que te está esperando.",
  levers: [
    { name: "Materiales, no colores", what: "Hay cuatro: plástico mate para la carcasa, pantalla para lo que se lee, tapas claras para las teclas y vidrio negro para las lámparas y los bots.", why: "Sabes qué puedes tocar por el material, antes de leer. Si todo fuera el mismo gris con distinta sombra, sería Relieve." },
    { name: "La tecla tiene cara frontal", what: "Bajo la tapa se ven 3 px de su costado. Al presionar baja 2 px en 35 ms y queda 1 px a la vista. Vuelve en 90 ms.", why: "El recorrido es lo que da la sensación de tecla. Si bajara los 3 px parecería que se hunde en la carcasa. No hay rebote: un buen botón no rebota." },
    { name: "Sombras cortas y duras", what: "Una tecla proyecta 5 px con desenfoque de 3. Una placa, 5 px con desenfoque de 6. Casi todo el volumen son líneas sin desenfoque.", why: "La luz está cerca y las piezas son chicas. Una sombra ancha y suave las haría flotar y se vería a juguete." },
    { name: "Lo elegido se enciende", what: "La sesión abierta y su tab tienen el mismo fondo que la pantalla, y están hundidos como ella.", why: "Una misma señal une las tres cosas: esta fila es lo que muestra la pantalla. No hace falta otro color para decirlo." },
    { name: "Un color de señal", what: "El naranja está solo en la lámpara de lo que te espera y en la tecla que lo resuelve. Crear un bot usa una tecla negra.", why: "En una consola real hay un botón de color, y es el importante. Si hubiera cinco, ninguno lo sería." },
    { name: "Lámparas con marco", what: "Cada punto de estado va dentro de un aro oscuro de 2.5 px. Lo que falló es cuadrado; lo que te espera, redondo y más grande.", why: "El naranja sobre gris claro no llega a 2:1. Con el aro se ve igual en cualquier carcasa, y la forma ayuda a quien no distingue rojo de naranja." },
    { name: "Mecánica en lo pequeño", what: "El esfuerzo es un fader con topes que salta de marca en marca en 110 ms, la cuota es una aguja que cae hacia el rojo y el trabajo en curso es el eje de un casete girando.", why: "Son objetos que ya sabes leer. La aguja dice cuánto queda por su posición, sin un número." },
    { name: "Esquinas cerradas", what: "Pantalla y placas usan 8 px, las teclas 5 px, las tapas chicas 3 px.", why: "El plástico moldeado tiene radios chicos. Con esquinas grandes el mismo dibujo parece de juguete." },
  ],
  wins: [
    "Es el que más cara propia tiene: una tecla suelta ya se reconoce",
    "Lo que se lee y lo que se toca nunca se confunden, y eso ayuda a quien no es técnico",
    "La carcasa y la pantalla cambian por separado, así que se puede personalizar mucho sin romperlo",
  ],
  risks: [
    "Es el más cargado de detalles. En jornadas largas puede cansar más que Humo",
    "Cada componente nuevo hay que construirlo como pieza. Si alguien pone un botón plano cualquiera, se nota enseguida",
    "La metáfora tiene límite: un menú o una tabla no existen en un aparato, y ahí hay que inventar con cuidado",
    "Se acerca a lo que hace Teenage Engineering. Hay que cuidar que sea de Crew y no un homenaje",
    "Con pantallas de baja densidad, las líneas de 1 px se ven más gruesas y el conjunto más dibujado",
  ],
  where: "Las teclas con recorrido, las agujas de cuota y las lámparas con marco funcionan sueltas en otro estilo. La regla del color único para lo que te espera conviene llevársela siempre.",
  refs: [
    { label: "Teenage Engineering OP-1: teclas del mismo material, un punto rojo y una pantalla negra", url: "https://teenage.engineering/products/op-1", shot: "soft/teenage-op1.png" },
    { label: "TP-7: la carcasa oscura se dibuja con filos de luz, no con sombras", url: "https://teenage.engineering/products/tp-7", shot: "futuristic/teenage-tp7.png" },
    { label: "Bevel: teclas con costado visible y recorrido, en componentes web", shot: "soft/bevel-controls.png" },
    { label: "Bevel, tema de bronce: hasta dónde se puede llegar antes de que pese demasiado", shot: "soft/bevel-agent-panel.png" },
  ],
  variants: [
    { key: "carcasa", label: "Carcasa", options: [{ id: "aluminio", label: "Aluminio" }, { id: "hueso", label: "Hueso" }, { id: "grafito", label: "Grafito" }, { id: "mar", label: "Verde mar" }] },
    { key: "pantalla", label: "Pantalla", options: [{ id: "tema", label: "Del tema" }, { id: "negra", label: "Negra" }] },
  ],
  slots: { Working, Quota },
  swatches: { light: ["#c7c9c9", "#d5d8d8", "#eff1ec", "#f6f6f3", "#2a2c2d", "#ff5f1f"], dark: ["#2f3132", "#3a3c3d", "#0f1110", "#626566", "#f1f1ed", "#ff5f1f"] },
} satisfies Direction;
