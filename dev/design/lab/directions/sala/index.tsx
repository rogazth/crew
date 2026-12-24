import type { Direction, SlotProps } from "../../types";
import luz from "../luz";
import "./sala.css";

/** In Settings there is no row to point at: a warm light there would call you to nowhere. */
const Backdrop = (p: SlotProps) => <luz.slots.Backdrop {...p} variants={p.view === "settings" && p.variants.estado === "esperan" ? { ...p.variants, estado: "trabajando" } : p.variants} />;

export default {
  id: "sala",
  name: "Sala",
  term: "warm monochrome, ambient light, tactile primary action",
  line: "El marco es una pared cálida con luz de ventana. La hoja es papel. Solo la decisión tiene cuerpo de tecla.",
  native: "light",
  layout: "inset",
  mix: [
    { from: "humo", what: "El marco cálido de tono medio y la hoja clara con doble borde. Es la base para ocho horas." },
    { from: "luz", what: "La luz de ventana sobre el marco, y el ámbar que se junta en la fila que te espera." },
    { from: "objeto", what: "La tecla con 2 px de recorrido, solo en el botón que confirma algo." },
  ],
  thesis:
    "Es mi apuesta principal. Humo resuelve la calma pero le falta algo propio, y Luz tiene la mejor idea pero deja texto sobre un fondo que cambia. Aquí cada una hace lo que sabe: lo que lees está siempre sobre papel opaco, y el marco, que antes solo rodeaba, ahora informa. Si alguien te espera lo notas de reojo, porque la pared se pone cálida justo en esa fila.",
  levers: [
    { name: "El marco trabaja", what: "La luz cae solo sobre el marco y el sidebar, multiplicada por el color de la pared.", why: "Al multiplicar, la luz nunca aclara más que el tono del marco. Por eso el texto blanco conserva su contraste en cualquier punto." },
    { name: "El inicio no tiene hoja", what: "Al abrir una sesión nueva solo están la pared, la luz y el campo de papel. La hoja aparece con el chat.", why: "Es una pantalla que se mira un momento. Ahí el estilo puede hablar sin estorbar a nadie." },
    { name: "Papel opaco para leer", what: "El chat, los menús y los dialogs no dejan pasar nada de atrás.", why: "Leer y decidir es el 90 % del uso. Ahí la mejor textura es ninguna." },
    { name: "Una sola cosa con cuerpo", what: "Allow, Create bot y enviar tienen un canto de 2 px y bajan al apretarlos. Todo lo demás es plano.", why: "Si todo tiene relieve, nada lo tiene. Así el cuerpo significa: esto hace algo de verdad." },
    { name: "Un cálido reservado", what: "El ámbar no aparece en ningún adorno, solo en lo que te espera.", why: "Un color que se usa para una sola cosa se aprende sin que nadie lo explique." },
  ],
  wins: ["Cansa poco y aun así se reconoce de lejos", "La idea principal ayuda a trabajar con varios agentes, que es para lo que existe Crew", "Si apagas la luz queda Humo, que ya funciona solo"],
  risks: ["Con el sidebar cerrado la luz tiene poco espacio: queda el marco de 9 px", "El shader corre mientras alguien trabaja. Hay que medir batería en una laptop real", "El tono medio pide calibrar en varias pantallas: en una mala se puede ver embarrado"],
  where: "Se puede aprobar por capas: primero el marco y la hoja, después la tecla, y al final la luz.",
  refs: [
    { label: "Tu captura del formulario: marco cálido y hoja anidada" },
    { label: "Factory: lo que te espera va primero", url: "https://factory.ai/", shot: "calm/factory-product.png" },
    { label: "Weiser y Brown, Designing Calm Technology", url: "https://calmtech.com/papers/designing-calm-technology" },
  ],
  variants: [{ key: "tono", label: "Pared", options: [{ id: "piedra", label: "Piedra" }, { id: "salvia", label: "Salvia" }, { id: "niebla", label: "Niebla" }] }, ...luz.variants],
  slots: { Backdrop },
  swatches: { light: ["#666158", "#7d776c", "#f6f5f2", "#ffffff", "#c98a3c"], dark: ["#2a2825", "#393632", "#1a1917", "#252321", "#f0a24a"] },
} satisfies Direction;
