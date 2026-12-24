import type { CSSProperties } from "react";
import type { Direction } from "../../types";
import "./relieve.css";

/** A ball that rolls in a groove. */
const Working = ({ size = 14 }: { size?: number }) => <span className="rl-work" style={{ "--s": `${size}px` } as CSSProperties}><i /></span>;
/** A small well and how full it is. */
const Quota = ({ left, label }: { left: number; label: string }) => <span className="rl-quota" role="img" aria-label={`${label}, ${Math.round(left * 100)}% left`} data-low={left < 0.15 || undefined} style={{ "--v": left } as CSSProperties}><i /></span>;

export default {
  id: "relieve",
  name: "Relieve",
  term: "neumorphism, soft UI, extruded and inset surfaces",
  line: "Una sola pieza de material con una luz arriba a la izquierda. Lo que sube se presiona, lo que baja guarda algo.",
  native: "light",
  layout: "floating",
  thesis:
    "El neumorfismo de 2020 se veía bien en una captura y fallaba al usarlo: todo tenía el mismo color y la misma sombra, así que nadie sabía qué era un botón. Aquí el relieve es un idioma de tres palabras. Subido: se puede presionar. Hundido: guarda lo que escribiste o elegiste. Plano: informa. Las listas, el texto y las tarjetas se quedan planos, y por eso las pocas cosas con volumen se encuentran sin buscar.",
  levers: [
    { name: "Un número decide la altura", what: "Cada control tiene una altura: 1 es subido, 0 es plano, -1 es hundido. Una sola fórmula de CSS convierte ese número en sombras.", why: "Si cada componente trae su propia sombra, la luz viene de varios lados y el truco se rompe. Con una fórmula, todo está bajo la misma lámpara." },
    { name: "Presionar cruza el cero", what: "Al hacer clic, la altura va de 1 a -1 en 90 ms y vuelve en 240 ms. La sombra de afuera se cierra, la tecla queda plana un instante y la sombra aparece adentro.", why: "Cambiar una sombra por otra se ve como un parpadeo. Pasar por todas las alturas se siente como un dedo empujando. Vuelve más lento porque el material cede y se recupera." },
    { name: "Cuatro sombras por pieza", what: "Una corta de contacto (1.5 y 2 px, desenfoque 3), una larga (5 y 6 px, desenfoque 13), una luz al lado contrario (-4 px, desenfoque 10) y un filo blanco de 1 px arriba.", why: "La corta dice que toca la superficie, la larga dice cuánto sube. Con una sola sombra ancha, la pieza parece flotar en niebla. Los tamaños chicos usan la misma receta a la mitad." },
    { name: "La junta de 1 px", what: "Cada control tiene alrededor una línea fina del mismo tono, más oscura en claro y más clara en oscuro, con contraste de 3:1 o más.", why: "Es lo que faltaba en 2020. Si borras todas las sombras, los botones y los campos siguen ahí. Se lee como la separación entre dos piezas moldeadas, no como un borde dibujado." },
    { name: "El piso también cambia", what: "Lo subido es un poco más claro que el material y lo hundido un poco más oscuro. En el switch, el piso del hueco se llena de color al prenderlo.", why: "La sombra confirma, el tono informa. Así el estado se entiende en una pantalla mala o con mucho sol." },
    { name: "Las hojas no llevan junta", what: "La barra lateral sale del mismo material, con una sombra muy ancha (12 y 14 px, desenfoque 34) y esquinas de 24 px, sin línea alrededor.", why: "Sin la junta no se confunde con un botón gigante. Los controles son piezas; las hojas son el terreno." },
    { name: "En oscuro manda la luz", what: "El material es un gris de verdad y no negro. El filo de arriba se ilumina, la junta es una línea clara y la sombra solo acompaña.", why: "Sobre un fondo oscuro una sombra casi no se ve. Si inviertes los colores del tema claro, todo se aplana." },
  ],
  wins: [
    "Se entiende con el tacto: subido, hundido y plano se aprenden en un minuto y valen para toda la app",
    "Los estados son físicos: un menú abierto deja su botón hundido hasta que lo cierras",
    "Cambiar de material es cambiar cuatro números, porque todo sale del mismo color",
  ],
  risks: [
    "Pide espacio. Las sombras necesitan 8 a 14 px libres alrededor, así que entran menos cosas por pantalla que en Humo o Trama",
    "La junta de 3:1 le quita parte de la suavidad que hizo famoso al estilo. Es el precio de que se pueda usar",
    "Los botones de icono y los modelos del composer son planos hasta que acercas el puntero. Es una excepción a la regla, para que la pantalla no se llene de bultos",
    "Animar sombras obliga a repintar. Aquí solo pasa en el control que tocas; llevarlo a una lista entera se notaría en un equipo lento",
    "Mucha gente recuerda el estilo como una moda de 2020 y puede verlo viejo antes de usarlo",
  ],
  where: "Sirve muy bien solo en los controles: botones, switch, segmentado y slider sobre las hojas lisas de otro estilo. La regla de subido y hundido se puede usar aunque las sombras sean mínimas.",
  refs: [
    { label: "Themesberg: el neumorfismo de 2020. Mira cómo una alerta, que solo informa, tiene el mismo relieve que un acordeón, que se abre", shot: "soft/themesberg-neumorphism.png" },
    { label: "Cult UI: botones con filo y color, que sí se distinguen del fondo", shot: "soft/cult-ui-neumorph.png" },
    { label: "Axess Lab: por qué falla cuando la sombra es lo único que marca un control", url: "https://axesslab.com/neumorphism/" },
    { label: "Josh Comeau: cómo armar sombras por capas con una sola luz", url: "https://www.joshwcomeau.com/css/designing-shadows/" },
  ],
  variants: [
    { key: "material", label: "Material", options: [{ id: "porcelana", label: "Porcelana" }, { id: "arcilla", label: "Arcilla" }, { id: "oliva", label: "Oliva" }, { id: "pizarra", label: "Pizarra" }] },
    { key: "profundidad", label: "Profundidad", initial: "media", options: [{ id: "suave", label: "Suave" }, { id: "media", label: "Media" }, { id: "marcada", label: "Marcada" }] },
  ],
  slots: { Working, Quota },
  swatches: { light: ["#dce0e2", "#e5e9eb", "#d3d7da", "#6c767c", "#1f4e68"], dark: ["#282c2e", "#363a3d", "#1a1e20", "#82898d", "#a4cbe2"] },
} satisfies Direction;
