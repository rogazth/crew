import type { Direction } from "../../types";
import "./humo.css";

export default {
  id: "humo",
  name: "Humo",
  term: "calm UI, warm monochrome, nested sheets",
  line: "Un marco gris cálido que se apaga y una hoja clara donde está el trabajo. Nada compite.",
  native: "light",
  layout: "inset",
  thesis:
    "Sale de tu referencia del formulario. La app se divide en dos temperaturas: alrededor, un tono medio y cálido donde vive la navegación; al centro, papel casi blanco. El ojo cae solo en la hoja porque es lo más claro de la pantalla. No hay sombras ni líneas que expliquen la estructura: la explica el color.",
  levers: [
    { name: "Dos valores, no diez grises", what: "El marco es un tono medio y la hoja es clara. No hay un tercer gris peleando.", why: "La diferencia de luz ya dice qué es navegación y qué es trabajo. Cada gris de más pide una explicación." },
    { name: "Doble borde de la hoja", what: "La hoja tiene un aro translúcido de 3 px y las esquinas de adentro y de afuera comparten centro.", why: "Si los dos radios fueran iguales, la esquina se vería más gruesa que los lados. Radio de afuera = radio de adentro + separación." },
    { name: "Un solo tinte", what: "Los textos, botones y bordes son el mismo marrón grisáceo con distinta fuerza, nunca negro puro.", why: "El negro sobre crema se ve pegado encima. Con el mismo tinte, todo parece impreso en el mismo papel." },
    { name: "Color solo cuando pasa algo", what: "Lo único azul o rojo de la pantalla es lo que te espera o lo que falló.", why: "Con el resto en calma, un punto de 7 px alcanza para llamarte. Con más color haría falta gritar." },
  ],
  wins: ["Cansa poco en jornadas largas: casi no hay contrastes duros fuera del texto", "Tiene cara propia sin efectos, así que envejece despacio", "Barato: no usa blur ni shaders"],
  risks: ["El tono medio complica el contraste. En tu referencia el texto secundario blanco no llega a 4.5:1; aquí el marco es más oscuro para que sí", "Mal calibrado se lee como apagado o como beige de moda", "En oscuro pierde parte de la gracia, porque ya no hay dos temperaturas tan distintas"],
  where: "El marco de color con la hoja clara funciona solo, con cualquier componente encima. También el doble borde, para los dialogs.",
  refs: [
    { label: "Tu captura del formulario: el marco, la hoja anidada, el tinte único" },
    { label: "Cursor: hojas cálidas anidadas y pasos en gris", url: "https://cursor.com/", shot: "calm/cursor.png" },
    { label: "Conductor: chat y panel casi sin marco", shot: "calm/conductor-product.png" },
    { label: "Linear: bajar el brillo de la navegación", url: "https://linear.app/now", shot: "calm/linear-ui-refresh.png" },
  ],
  variants: [{ key: "tono", label: "Tono", options: [{ id: "piedra", label: "Piedra" }, { id: "salvia", label: "Salvia" }, { id: "niebla", label: "Niebla" }, { id: "ciruela", label: "Ciruela" }] }],
  swatches: { light: ["#6f6a60", "#8b867b", "#f5f5f2", "#ffffff", "#5b5347"], dark: ["#2b2926", "#3a3733", "#1b1a18", "#262422", "#e9e4da"] },
} satisfies Direction;
