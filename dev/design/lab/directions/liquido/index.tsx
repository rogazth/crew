import type { CSSProperties } from "react";
import costa from "../../../art/storm.jpg";
import nube from "../../../art/pink.jpg";
import ocaso from "../../../art/winter.jpg";
import type { Direction, SlotProps } from "../../types";
import { Optics } from "./Optics";
import "./liquido.css";

const PICS: Record<string, string> = { costa, nube, ocaso };
const Backdrop = ({ variants }: SlotProps) => variants.fondo === "rejilla" ? <i className="liq-grid" /> : <><img className="liq-pic" src={PICS[variants.fondo ?? "costa"]} alt="" draggable={false} /><i className="liq-grade" /></>;
const Working = ({ size = 14 }: { size?: number }) => <span className="liq-work" style={{ "--s": `${size}px` } as CSSProperties}><i /></span>;
const Quota = ({ left, label }: { left: number; label: string }) => <span className="liq-quota" role="img" aria-label={`${label}, ${Math.round(left * 100)}% left`} data-low={left < 0.15 || undefined}><i style={{ "--v": left } as CSSProperties} /></span>;

export default {
  id: "liquido",
  name: "Líquido",
  term: "liquid glass, refraction, lens, specular rim",
  line: "Los controles son lentes que flotan sobre el contenido. En el borde, lo que hay detrás se dobla.",
  native: "light",
  layout: "floating",
  thesis:
    "Se confunde con el esmerilado, y la prueba para distinguirlos es fácil: mira el borde. El vidrio líquido casi no desenfoca; tuerce. La luz entra por un canto curvo y sale en otro lugar, igual que en un vaso de agua. Elige el fondo Rejilla y verás las líneas rectas doblarse. Luego ve al chat y desplázalo: los botones se deforman al pasar bajo el campo de escribir. Aquí hay dos materiales. Es vidrio lo que flota: sidebar, tabs, campo de escribir, menús y el marco de los dialogs. Es papel lo que se lee.",
  levers: [
    { name: "El borde dobla la luz", what: "Un canto de 26 px en los paneles mueve la imagen hasta 34 px hacia adentro. En el centro no la mueve nada. Lo hace un mapa de desplazamiento: una imagen donde el rojo dice cuánto correr cada píxel a los lados y el verde cuánto hacia arriba o abajo.", why: "El número sale de la ley de Snell con el índice del vidrio, 1.5. Por eso la curva es fuerte en la orilla y se calma enseguida. Un efecto parejo se vería como un espejo de feria." },
    { name: "Un desenfoque de apenas 2 px", what: "Es lo justo para que la textura del fondo no pelee con las letras.", why: "Si desenfocas mucho borras las formas, y sin formas no hay nada que doblar. Ahí es donde deja de ser líquido y pasa a ser esmerilado." },
    { name: "Un brillo con dirección", what: "La línea clara del borde es intensa donde mira a la luz, vuelve más débil al otro lado y casi desaparece entre las dos. Cada cuadro trae su propio ángulo.", why: "Un borde blanco parejo se lee como una línea dibujada. Uno que cambia con la forma se lee como un canto con volumen." },
    { name: "Lechoso al centro, claro en la orilla", what: "El tinte blanco cubre el 56 % donde hay texto y se desvanece en los últimos 9 px, donde nunca hay letras.", why: "Así el contraste del texto y el efecto no compiten: cada uno tiene su zona." },
    { name: "Lo que tocas se vuelve lente", what: "Mantén apretado un slider, un switch o un segmentado. La pieza se vuelve transparente, crece y amplía lo que tiene debajo: 1.5 veces en el slider. Un botón se hincha 4.5 % y se ilumina bajo el dedo.", why: "La transparencia dice que lo tienes agarrado y deja ver el valor que el dedo taparía. En reposo son piezas blancas y sólidas, porque un control que no se usa no tiene que llamar." },
    { name: "Curvas que comparten centro", what: "Hoja de 26 px, separación de 8, tira de tabs de 18, relleno de 4, tab de 14.", why: "Cada radio es el de afuera menos la separación. En un material que vive de sus bordes, dos curvas que no coinciden se notan más que en cualquier otro." },
  ],
  wins: [
    "Es el que más se recuerda, y el efecto es real: el navegador mueve los píxeles que hay detrás",
    "Da más espacio al chat, porque el texto sigue por debajo de los controles en vez de cortarse en una línea",
    "Cambiar el cuadro cambia toda la app, y la forma sigue siendo de Crew",
  ],
  risks: [
    "La legibilidad es la queja más repetida en 2026, sobre todo entre quienes usan el sistema de Apple a diario. Cuando algo oscuro pasa bajo el campo de escribir, se alcanza a ver detrás de tus palabras. Eso no se elimina del todo sin quitar la transparencia",
    "Por eso existe Opaco: las mismas formas, sin imagen detrás y sin filtros. Si el sistema pide menos transparencia, se activa por su cuenta. Hay quien dice que necesitar ese botón ya admite que la idea falla",
    "Cuesta. En el chat hay cuatro láminas con filtro a la vez (tres en Inset), y cada menú o dialog suma una. Se recalculan cuando algo se mueve debajo o encima, y eso incluye el texto que escribe un agente. Además, cambiar el tamaño de la ventana obliga a dibujar de nuevo sus mapas. Hay que medirlo en un portátil modesto antes de decidir",
    "Solo funciona en Chromium. En Crew sirve porque es Electron, pero una versión para Safari perdería la curva",
    "Es el estilo de Apple. Usado entero, Crew puede verse como una copia",
  ],
  where: "La lente en el slider, el switch y el segmentado funciona sola sobre cualquier otro estilo: aparece solo mientras aprietas, así que casi no cuesta. El campo de escribir flotando sobre el chat también se puede llevar, con vidrio o sin él.",
  refs: [
    { label: "Apple: el vidrio es para la navegación y los controles, no para el contenido", url: "https://developer.apple.com/design/human-interface-guidelines/materials", shot: "glass/apple-hig-materials.png" },
    { label: "macOS: panel de vidrio junto a un documento blanco y opaco", shot: "glass/apple-macos.png" },
    { label: "kube.io: la física explicada paso a paso, con la lente que amplía", url: "https://kube.io/blog/liquid-glass-css-svg/", shot: "glass/kube-magnifying-glass.png" },
    { label: "kube.io: el switch que se vuelve lente", url: "https://kube.io/blog/liquid-glass-css-svg/", shot: "glass/kube-glass-switch.png" },
    { label: "Lo que hay que evitar: texto blanco directo sobre una foto", shot: "glass/ybouane-liquidglass.png" },
  ],
  variants: [
    { key: "cristal", label: "Cristal", options: [{ id: "claro", label: "Claro" }, { id: "normal", label: "Normal" }, { id: "opaco", label: "Opaco" }], initial: "normal" },
    { key: "fondo", label: "Fondo", options: [{ id: "costa", label: "Costa" }, { id: "nube", label: "Nube" }, { id: "ocaso", label: "Ocaso" }, { id: "rejilla", label: "Rejilla" }] },
  ],
  slots: { Backdrop, Defs: Optics, Working, Quota },
  swatches: { light: ["#a9c9cc", "#33606f", "#e3f0f0", "#ffffff", "#00566a"], dark: ["#17302f", "#2b4a4c", "#1a2b2e", "#111518", "#8fdcec"] },
} satisfies Direction;
