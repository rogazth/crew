import type { CSSProperties } from "react";
import type { Direction } from "../../types";
import { Wall } from "./Wall";
import "./luz.css";

/** The same light that goes around the window, at the size of a letter. */
const Working = ({ size = 14 }: { size?: number }) => (
  <svg className="luz-work" width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden>
    <rect x="2" y="1.5" width="10" height="11" rx="2" />
    <rect x="2" y="1.5" width="10" height="11" rx="2" pathLength={100} />
  </svg>
);
/** A small window: the light in it is what is left. */
const Quota = ({ left, label }: { left: number; label: string }) => (
  <span className="luz-quota" role="img" aria-label={`${label}, ${Math.round(left * 100)}% left`} data-low={left < 0.15 || undefined} style={{ "--v": left } as CSSProperties}><i /></span>
);

export default {
  id: "luz",
  name: "Luz",
  term: "calm technology, ambient display, peripheral information",
  line: "Una pared y la luz de una ventana. Cómo cae esa luz te dice qué hacen tus agentes, sin leer nada.",
  native: "light",
  layout: "floating",
  thesis:
    "Mark Weiser y John Seely Brown escribieron en 1995 que la tecnología calmada vive en la periferia y pasa al centro solo cuando hace falta. Aquí la app casi no tiene color y el dato es la luz. Si nadie trabaja, entra luz de día y todo está quieto. Si trabajan, una claridad recorre el borde. Si uno te espera, una luz cálida se junta donde tienes que responder. Si algo falló, anochece abajo. Lo notas de reojo mientras lees otra cosa.",
  levers: [
    { name: "Una sola luz cálida", what: "La luz del día es casi neutra a toda hora: su croma, que mide cuánto color hay, llega a 0.01 en claro y 0.03 en oscuro. La que te llama es ámbar, con croma 0.09 y 0.14, y aparece solo cuando alguien te espera.", why: "Si la tarde también fuera naranja, no sabrías si es la hora o si te necesitan. Un aviso funciona cuando nada más se le parece." },
    { name: "La luz va al lugar", what: "El programa mide dónde está la tarjeta del permiso y lleva la luz hasta ahí. Si estás en otra pantalla, la lleva a la fila de esa sesión.", why: "Un punto rojo dice que pasa algo. Una luz sobre la tarjeta dice además dónde, y te ahorra buscar." },
    { name: "Una señal manda", what: "Con uno que te espera, uno que trabaja y uno que falló, el primero va al 100 %, el borde baja al 45 % y el anochecer al 28 %. La luz del día baja al 68 % para dejarle sitio.", why: "Tres señales con la misma fuerza son ruido. Siempre gana lo que solo tú puedes resolver." },
    { name: "Tan lento que no se mira", what: "La vuelta al borde tarda 26 segundos, la respiración 9, y un cambio de estado se acomoda en unos 2. Si nadie trabaja no se dibuja ni un cuadro.", why: "El ojo salta solo hacia lo que se mueve rápido en los costados. Más lento que eso, la luz se percibe sin interrumpir." },
    { name: "La luz tiene una causa", what: "La mancha tiene cristales, barrotes, un ángulo, un borde más blando lejos del vidrio y una textura de pared del 1 %.", why: "Reconoces la escena, así que el cerebro la archiva como fondo. Un degradado sin causa se queda pidiendo explicación." },
    { name: "Todo recibe esa luz", what: "En la mañana el brillo de botones y hojas está a la izquierda y su sombra cae a la derecha. En la tarde se invierte. Lo elegido no se oscurece: se ilumina.", why: "Si la sombra de un botón contradice a la pared, el truco se cae. Una sola fuente de luz hace que las piezas parezcan estar en el mismo cuarto." },
  ],
  wins: ["Sabes cómo va todo desde el otro lado del escritorio, sin contar puntos de colores", "Crew se reconoce por cómo se comporta, incluso con otra letra u otros botones", "En calma no gasta: la animación se detiene por completo"],
  risks: [
    "Nadie nace sabiendo qué significa cada luz. Por eso los puntos y los textos siguen ahí: la luz repite el dato, nunca lo reemplaza",
    "Con el brillo de la pantalla bajo, la ventana tapada por otra app o poca visión, casi no se nota. No puede ser el único aviso",
    "En la versión clara, la luz que recorre el borde es blanca sobre gris: es la señal más débil de las cuatro",
    "Con agentes trabajando todo el día, la animación corre todo el día. Va a 30 cuadros por segundo y un shader simple, pero en una laptop vieja hay que medir la batería",
    "En los layouts Inset y Flat la hoja tapa buena parte de la pared, y la idea pierde fuerza. Necesita Floating",
  ],
  where: "La luz que va hasta el permiso sirve en cualquier estilo con un fondo visible. También la regla de guardar un solo color cálido para lo que te espera.",
  refs: [
    { label: "Weiser y Brown, Designing Calm Technology, 1995", url: "https://calmtech.com/papers/designing-calm-technology" },
    { label: "Linear: bajar el brillo de lo que solo orienta", url: "https://linear.app/now", shot: "calm/linear-ui-refresh.png" },
    { label: "El orbe de ElevenLabs: el estado como luz, pero en el centro de la mirada. Aquí es lo contrario", shot: "other/elevenlabs-orb.png" },
  ],
  variants: [
    { key: "estado", label: "Estado", options: [{ id: "calma", label: "En calma" }, { id: "trabajando", label: "Trabajando" }, { id: "esperan", label: "Te esperan" }, { id: "fallo", label: "Algo falló" }], initial: "esperan" },
    { key: "hora", label: "Hora", options: [{ id: "manana", label: "Mañana" }, { id: "mediodia", label: "Mediodía" }, { id: "tarde", label: "Tarde" }, { id: "noche", label: "Noche" }] },
  ],
  slots: { Backdrop: Wall, Working, Quota },
  swatches: { light: ["#dadedf", "#fcfdfc", "#ffd49a", "#a8676d", "#23282c"], dark: ["#1b1d1f", "#33373a", "#8a6233", "#5c2a30", "#eceeef"] },
} satisfies Direction;
