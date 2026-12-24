import type { CSSProperties } from "react";
import type { Direction } from "../../types";
import "./papel.css";

/** A line being written. */
const Working = ({ size = 14 }: { size?: number }) => <span className="papel-work" style={{ "--s": `${size}px` } as CSSProperties}><i /></span>;
/** A bot is its capital letter: the page already has everything it needs to draw a face. */
const Face = ({ bot, size, busy }: { bot: string; size: number; busy?: boolean }) => <span className="papel-face" data-busy={busy || undefined} style={{ "--s": `${size}px` } as CSSProperties} role="img" aria-label={bot}>{bot[0]}</span>;
/** The name and the number. A small ring would need a legend. */
const Quota = ({ left, label }: { left: number; label: string }) => <span className="papel-quota" data-low={left < 0.15 || undefined} aria-label={`${label}, ${Math.round(left * 100)}% left`} role="img">{label} <b>{Math.round(left * 100)}</b></span>;

export default {
  id: "papel",
  name: "Papel",
  term: "editorial design, Swiss typography, marginalia",
  line: "Lo que escribe un agente, compuesto como la página de un libro. Sin cajas: solo letra, espacio y unas pocas líneas.",
  native: "light",
  layout: "flat",
  thesis:
    "En Crew se lee más de lo que se hace clic. Este estilo parte de ahí y trata cada respuesta como una página: una columna de texto con el ancho justo para leer, y un margen a la izquierda donde van las notas, es decir, cuánto tardó, qué archivo guardó, quién habla. No hay tarjetas ni burbujas ni íconos en la navegación. Lo importante es más grande o más negro, lo secundario es más chico o está al margen.",
  levers: [
    { name: "Ancho de línea", what: "La columna mide unas 65 letras. Con Medida puedes probar 55 y 75.", why: "Al terminar una línea, el ojo tiene que encontrar la siguiente. Pasadas las 75 letras se pierde y relee; con menos de 45 salta demasiado. Es la razón por la que un libro no es ancho." },
    { name: "Dos voces, dos letras", what: "El agente escribe con serifa a 17 px e interlínea de 1.52. Tú y la interfaz, con una letra sin serifa a 13 y 14.5 px.", why: "Sabes quién habla antes de leer. Las burbujas hacen ese trabajo con cajas y color; aquí lo hace la forma de la letra y sobra todo lo demás." },
    { name: "El margen trabaja", what: "Una columna de 132 px lleva pasos, archivo y quién habla, a 12.5 px y alineada con el párrafo al que pertenece.", why: "Es dato que quieres tener cerca pero no leer cada vez. Dentro del texto lo cortaría; en el margen lo saltas sin esfuerzo." },
    { name: "Dos tintas", what: "Negro y magenta, como una impresión barata a dos colores. El magenta aparece solo donde alguien te espera, y el rojo solo donde algo falló.", why: "En una página casi sin color, una palabra magenta de 13 px se ve desde lejos." },
    { name: "Las líneas dicen algo", what: "Una línea fina separa. Una gruesa de 2 px marca lo elegido. Una línea sola espera que escribas.", why: "Sin cajas, la línea es lo único que explica un control. Si cada una significa siempre lo mismo, no hace falta más." },
    { name: "Estados con palabras", what: "En la lista dice Needs you, Working o Failed. No hay puntos de colores.", why: "Un punto azul hay que aprenderlo. Una palabra no, y además sirve a quien no distingue colores." },
  ],
  wins: ["Es el estilo donde mejor se lee una respuesta larga, que es lo que más se hace en Crew", "No depende de ninguna moda ni efecto, y no cuesta nada de rendimiento", "Los estados se entienden sin leyenda"],
  risks: [
    "Sin cajas, un botón se parece a un enlace y un campo a una línea. Quien llega de otra app puede dudar un segundo de qué se toca",
    "Perdona poco: con textos largos o nombres raros, un espacio mal puesto se nota enseguida porque no hay nada que lo tape",
    "Los estados con palabras ocupan ancho. En la barra lateral le quitan unas 8 letras al título de la sesión, y en alemán o portugués quitarían más",
    "Se ve serio. A alguien que busca una herramienta amable le puede parecer un periódico",
    "El margen necesita una ventana ancha: por debajo de 680 px las notas vuelven a quedar entre los párrafos",
  ],
  where: "La columna de texto con su margen vale por sí sola para las respuestas, aunque el resto de la app sea de otro estilo. Los estados con palabras también.",
  refs: [
    { label: "iA Writer: una herramienta cuya única decoración es la letra", url: "https://ia.net/writer", shot: "other/ia-writer-hero.png" },
    { label: "Every: jerarquía de revista, con reglas finas", shot: "other/every-editorial.png" },
    { label: "Butterick, Practical Typography: medida e interlínea", url: "https://practicaltypography.com/line-length.html" },
    { label: "Tufte CSS: notas al margen en la web", url: "https://edwardtufte.github.io/tufte-css/" },
  ],
  variants: [
    { key: "letra", label: "Letra", options: [{ id: "libro", label: "Libro" }, { id: "suiza", label: "Suiza" }, { id: "borrador", label: "Borrador" }] },
    { key: "medida", label: "Medida", options: [{ id: "angosta", label: "55 letras" }, { id: "media", label: "65 letras" }, { id: "ancha", label: "75 letras" }], initial: "media" },
  ],
  slots: { Working, Face, Quota },
  swatches: { light: ["#ffffff", "#eef1f3", "#16181a", "#5d6368", "#a80f5e"], dark: ["#16181a", "#202326", "#e6e7e6", "#9aa0a4", "#ff94c2"] },
} satisfies Direction;
