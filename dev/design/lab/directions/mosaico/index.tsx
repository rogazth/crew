import type { CSSProperties } from "react";
import type { Direction } from "../../types";
import { Bento } from "./Bento";
import "./mosaico.css";

/** Three tiles and one gap: they take turns to slide into it, like the puzzle. */
const Tiles = ({ size = 14 }: { size?: number }) => <span className="mos-work" style={{ "--s": `${size}px` } as CSSProperties}><i /><i /><i /></span>;

export default {
  id: "mosaico",
  name: "Mosaico",
  term: "bento UI, tactile UI, friendly craft",
  line: "Piezas blancas, redondas y grandes sobre una cuadrícula gris. Todo da ganas de apretarlo y responde como algo físico.",
  native: "light",
  layout: "inset",
  thesis:
    "Sale de tu captura con los controles blancos y el azul. La hoja es una mesa gris muy clara y cada cosa que puedes tocar es una pieza blanca apoyada encima. Un solo color dice qué está elegido y cuál es el botón principal. Es más grande y más redonda que una app de programador a propósito: Crew también es para quien nunca abrió una terminal. El inicio es un mosaico de piezas que funcionan, con lo que te espera, lo que está en marcha, lo que falló y lo que te queda.",
  levers: [
    { name: "Blanco sobre gris claro", what: "La mesa es #f3f4f6 y las piezas son blanco puro, con un borde del 6 % y dos sombras de 1 y 4 px.", why: "La diferencia entre los dos es de apenas un 3 % de luz, y basta: lo blanco se lee como más cerca. Con sombras grandes parecería flotar y no estar apoyado." },
    { name: "Tamaño generoso", what: "Botones de 38 px, campos de 42 y filas de 36, con texto de 14. En los otros estilos los botones miden 32.", why: "Un botón más grande se acierta más rápido y con menos cuidado. También se ve menos intimidante, que es la mitad del trabajo con alguien que recién empieza." },
    { name: "Esquinas con el mismo centro", what: "Todo sale de un número, el radio del control (13). La pieza que lo rodea suma su espacio: control 13, composer 20, hoja 24.", why: "Si adentro y afuera usan el mismo radio, la esquina se ve gorda. Con la resta exacta, el hueco mide igual en la curva y en el lado." },
    { name: "Bajar rápido, volver con resorte", what: "Al apretar, el botón baja a 0.97 en 80 ms. Al soltar vuelve en 420 ms, se pasa por un 5 % del recorrido y se queda quieto.", why: "Una tecla baja cuando la empujas y sube sola. Si la bajada también fuera lenta, sentirías retraso. Más de un 10 % de rebote ya parece de juguete." },
    { name: "Movimiento solo donde no estorba", what: "Tienen resorte los botones, los switches, el segmentado y la entrada del inicio. Filas, tabs y escritura no se mueven.", why: "Una animación que ves cien veces al día es solo espera. Por eso los dígitos que ruedan están en el inicio y en ningún otro lado." },
    { name: "Cada estado tiene forma y color", what: "Te espera es un círculo naranja con un signo de exclamación. Falló es un cuadrado rojo con una cruz. Trabaja son tres fichas que se deslizan.", why: "El acento se puede cambiar, así que los estados no pueden depender de él. La forma además sirve si no distingues naranja de rojo." },
  ],
  wins: ["Es el más fácil de entender para alguien que no programa", "Se siente propio al usarlo, que es lo que una captura no muestra", "Se adapta bien: con cambiar acento y redondeo parece otra app sin romper nada"],
  risks: [
    "Entra menos en pantalla: con las mismas medidas ves 2 o 3 sesiones menos que en Humo. Para quien maneja veinte agentes hace falta un modo compacto",
    "Es un lenguaje muy visto en apps de consumo y en portadas de Dribbble. Lo salvan la respuesta al tacto y que cada pieza sea un dato real",
    "Un inicio con cuatro piezas compite con el campo de escribir. Si alguien tiene veinte sesiones, hay que decidir cuáles merecen una pieza",
    "El blanco sobre gris casi no tiene contraste, unas 1.1 veces. Los campos se reconocen por su texto y su sombra, y quien ve poco los va a distinguir peor",
    "El rebote cansa si se copia a todo. La lista de qué se mueve y qué no es parte del estilo",
  ],
  where: "La respuesta al apretar (0.97, 80 ms y resorte) sirve en cualquier estilo. El mosaico del inicio también, con otra piel.",
  refs: [
    { label: "Tu captura de los controles: piezas blancas, cuadrícula y un azul claro" },
    { label: "Family: una app de dinero que se siente amable por cómo se mueve", url: "https://benji.org/family-values", shot: "calm/family-story.png" },
    { label: "Emil Kowalski: por qué escalar a 0.97 al apretar", url: "https://emilkowal.ski/ui/7-practical-animation-tips" },
  ],
  variants: [
    { key: "acento", label: "Acento", options: [{ id: "azul", label: "Azul" }, { id: "verde", label: "Verde" }, { id: "chicle", label: "Chicle" }, { id: "tinta", label: "Tinta" }] },
    { key: "redondeo", label: "Redondeo", options: [{ id: "suave", label: "Suave" }, { id: "medio", label: "Medio" }, { id: "maximo", label: "Máximo" }], initial: "medio" },
  ],
  slots: { Canvas: Bento, Working: Tiles },
  swatches: { light: ["#ffffff", "#f3f4f6", "#e8f0fe", "#2468e5", "#1c1d21"], dark: ["#1d1e22", "#141518", "#282a2f", "#2f6de8", "#f0f1f3"] },
} satisfies Direction;
