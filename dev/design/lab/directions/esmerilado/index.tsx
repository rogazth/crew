import type { CSSProperties } from "react";
import amanecer from "../../../art/winter.jpg";
import bosque from "../../../art/fleecy.jpg";
import grafito from "../../../art/heade.jpg";
import mar from "../../../art/firs.jpg";
import type { Direction, SlotProps } from "../../types";
import "./esmerilado.css";

const ROOMS: Record<string, string> = { amanecer, bosque, mar, grafito };
/** Blurred once and still: the browser keeps it as one picture, and every pane over it is only a tint. */
const Backdrop = ({ variants }: SlotProps) => <div className="esm-room"><img src={ROOMS[variants.luz ?? "amanecer"]} alt="" draggable={false} /><i /></div>;
const Working = ({ size = 14 }: { size?: number }) => <span className="esm-work" style={{ "--s": `${size}px` } as CSSProperties}><i /></span>;
const Quota = ({ left, label }: { left: number; label: string }) => <span className="esm-quota" role="img" aria-label={`${label}, ${Math.round(left * 100)}% left`} data-low={left < 0.15 || undefined}><i style={{ "--v": left } as CSSProperties} /></span>;

export default {
  id: "esmerilado",
  name: "Esmerilado",
  term: "frosted glass, vibrancy, mica, acrylic",
  line: "Vidrio mate. La luz de la habitación lo tiñe todo, pero no se distingue ninguna forma.",
  native: "dark",
  layout: "inset",
  thesis:
    "Piensa en la puerta de una ducha: sabes que hay alguien detrás, no quién es. Este vidrio está lijado. No dobla nada y no brilla; solo deja pasar color. Detrás de la ventana hay un cuadro tan desenfocado que queda su luz y nada más, y cada panel lo cubre con más o menos de su propio tono. A eso le llamo grosor. Donde se navega es fino y entra el color. Donde se lee es grueso y casi no entra. Es lo que hacen el sidebar de macOS y las ventanas de Windows 11.",
  levers: [
    { name: "Un desenfoque que borra las formas", what: "52 px para la habitación, contra 2 px en el vidrio líquido. Desplaza el chat: el texto que pasa bajo el campo de escribir se vuelve niebla en vez de doblarse.", why: "El ojo intenta leer cualquier forma que reconoce. Si solo queda color, deja de intentarlo y el texto de encima gana." },
    { name: "Grosor según la importancia", what: "El marco cubre el 50 % del fondo, la hoja del chat el 84 %, y los menús y dialogs el 88 %. Estos además desenfocan 36 px lo que tapan, porque debajo hay texto.", why: "Es una sola regla para toda la app: cuanto más hay que leer, menos se ve lo de atrás. No hace falta inventar un gris nuevo para cada panel." },
    { name: "Color subido antes de cubrir", what: "La saturación del fondo sube a 1.7 veces.", why: "Desenfocar mezcla los colores y los vuelve grises. Sin este paso el vidrio se ve sucio. Es la diferencia entre un sidebar de macOS y un panel gris con transparencia." },
    { name: "Ruido que no se ve", what: "Un grano fino que cambia cada punto un 1 % de media.", why: "Un degradado muy lento se rompe en franjas, porque la pantalla solo tiene 256 pasos por color. El grano las disuelve, y de paso le da al material su aspecto mate." },
    { name: "Una sola línea de luz, arriba", what: "Un píxel blanco al 13 % en el canto superior de cada pieza. Ni en los lados ni abajo.", why: "Es la única pista de que el panel tiene canto. Si la línea diera toda la vuelta sería un borde, y si brillara volvería a ser vidrio líquido." },
    { name: "Apretar es hundir", what: "Un botón apretado se oscurece y pierde su línea de luz. No crece ni se mueve.", why: "Un material mate y pesado no rebota. Las esquinas también son sobrias: 12 px en la hoja, 7 en los controles." },
  ],
  wins: [
    "Es barato: el fondo se desenfoca una vez y queda como una imagen fija. En el inicio y en ajustes no hay ningún filtro en vivo, y en el chat hay dos",
    "Tiene ambiente sin distraer. Cambia la luz y cambia el ánimo, sin tocar un solo control",
    "Se siente parte del sistema en macOS y en Windows, y ahí la app real puede usar el fondo de verdad del escritorio",
  ],
  risks: [
    "Es discreto. Con un fondo gris se confunde con una app oscura cualquiera: su carácter depende de la luz elegida",
    "El color del fondo se mezcla con el de los estados. Un aviso ámbar sobre Amanecer llama menos que sobre Grafito",
    "En Fino el fondo se nota tanto que hubo que oscurecer o aclarar más el texto secundario para que se lea. Aun así el peor caso queda en 4.8:1, muy cerca del mínimo de 4.5, y lo secundario ya casi no se distingue de lo principal",
    "Demasiado desenfoque con poca luz se ve como vaselina, otra queja conocida. La salida es más tinte, no más desenfoque",
    "En Linux no hay un efecto del sistema equivalente, así que allí siempre sería esta imagen simulada",
  ],
  where: "El campo de escribir y la barra de tabs que vuelven niebla lo que pasa por debajo sirven en cualquier estilo. También los menús: un panel grueso y mate se lee bien encima de lo que sea.",
  refs: [
    { label: "Apple: materiales de finos a gruesos, y cuándo usar cada uno", url: "https://developer.apple.com/design/human-interface-guidelines/materials", shot: "glass/apple-hig-materials.png" },
    { label: "Windows: mica toma el color del escritorio una sola vez, por eso es barato", url: "https://learn.microsoft.com/windows/apps/design/style/mica" },
    { label: "Aave: desenfoque y tinte solo en controles pequeños", url: "https://aave.com/design/building-glass-for-the-web", shot: "glass/aave-glass.png" },
    { label: "Compara: una tarjeta que desenfoca, dobla y pone texto sobre una foto", shot: "glass/liquid-glass-react.png" },
  ],
  variants: [
    { key: "grosor", label: "Grosor", options: [{ id: "fino", label: "Fino" }, { id: "medio", label: "Medio" }, { id: "grueso", label: "Grueso" }], initial: "medio" },
    { key: "luz", label: "Luz", options: [{ id: "amanecer", label: "Amanecer" }, { id: "bosque", label: "Bosque" }, { id: "mar", label: "Mar" }, { id: "grafito", label: "Grafito" }] },
  ],
  slots: { Backdrop, Working, Quota },
  swatches: { light: ["#ecd9c3", "#d3d2ca", "#f7f3ef", "#ffffff", "#4a322a"], dark: ["#6f4d36", "#3b3631", "#291d19", "#35292a", "#f2dfd6"] },
} satisfies Direction;
