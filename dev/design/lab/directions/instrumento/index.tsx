import { useEffect, useState, type CSSProperties } from "react";
import { SESSIONS } from "../../scene/data";
import type { Direction, SlotProps } from "../../types";
import "./instrumento.css";

/* The dial: the real time, on an arc that turns. One hour is 8.4 degrees and one mark is 5 minutes, so at this radius a mark falls every 8 px. */
const R = 640, HOUR = 8.4, TOP = 74, MID = 700;
const at = (minutes: number, r: number) => {
  const a = ((minutes / 60) * HOUR * Math.PI) / 180;
  return [MID + Math.sin(a) * r, TOP + R - Math.cos(a) * r] as const;
};
const minutesAgo = (when: string) => (when === "now" ? 0 : when.endsWith("m") ? parseInt(when) : when.endsWith("h") ? parseInt(when) * 60 : null);
/** The same sessions as the sidebar, at the moment they last moved. What is older than the arc is not drawn. */
const EVENTS = SESSIONS.flatMap((s) => { const ago = minutesAgo(s.when); return ago === null || ago > 300 ? [] : [{ ...s, ago }]; });

function useNow(live: boolean) {
  const [now, set] = useState(() => new Date());
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => set(new Date()), 5000);
    return () => clearInterval(t);
  }, [live]);
  return now;
}

function Dial({ live }: { live: boolean }) {
  const now = useNow(live);
  const minute = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const first = Math.ceil((minute - 460) / 5) * 5;
  const marks = Array.from({ length: 184 }, (_, i) => first + i * 5);
  const sheet = { className: "ins-dial", width: 1400, height: 560, viewBox: "0 0 1400 560", "aria-hidden": true };
  // Two sheets: the arc fades towards the sides of the window, the names of the sessions never do.
  return (
    <>
    <div className="ins-arc"><svg {...sheet}>
      {marks.map((m) => {
        const off = m - minute, hour = m % 60 === 0;
        const [x1, y1] = at(off, R), [x2, y2] = at(off, R - (hour ? 20 : m % 15 === 0 ? 12 : 6));
        const [tx, ty] = at(off, R - 36);
        return (
          <g key={m} data-ahead={off > 0 || undefined} data-hour={hour || undefined}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} />
            {hour && Math.abs(off) > 40 && <text x={tx} y={ty + 4} textAnchor="middle">{String((((m / 60) % 24) + 24) % 24).padStart(2, "0")}</text>}
          </g>
        );
      })}
    </svg></div>
    <svg {...sheet}>
      {EVENTS.map((e, i) => {
        // Two that are almost at the same minute take different heights, and what is happening now is written on the side that is still empty.
        const crowded = e.ago > 0 && e.ago < 15;
        const reach = e.ago === 0 ? 26 : crowded ? 34 : 12;
        const [x1, y1] = at(-e.ago, R), [x2, y2] = at(-e.ago, R + reach);
        const right = e.ago === 0;
        return (
          <g key={i} className="ins-event" data-status={e.status} data-far={e.ago > 120 || undefined}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} />
            <text x={x2 + (right ? 10 : -8)} y={y2 + (right ? 8 : 4)} textAnchor={right ? "start" : "end"}>{e.title}</text>
          </g>
        );
      })}
      <path className="ins-needle" d={`M${MID} ${TOP - 30}V${TOP + 34}`} />
      <text className="ins-time" x={MID} y={TOP + 62} textAnchor="middle">{now.toTimeString().slice(0, 5)}</text>
    </svg>
    </>
  );
}

function Canvas({ view, live }: SlotProps) {
  return <><i className="ins-grid" />{view === "start" && <Dial live={live} />}</>;
}

/** A stopwatch hand going round its dial. */
const Working = ({ size = 14 }: { size?: number }) => (
  <svg className="ins-work" width={size} height={size} viewBox="0 0 16 16" aria-hidden>
    <circle cx="8" cy="8" r="6.4" />
    <path className="ins-hand" d="M8 8V2.6" />
  </svg>
);

/** Eleven marks, one every 10 %. The lit ones are what is left. */
const Quota = ({ left, label }: { left: number; label: string }) => (
  <span className="ins-quota" role="img" aria-label={`${label}, ${Math.round(left * 100)}% left`} data-low={left < 0.15 || undefined}>
    <span>{Array.from({ length: 11 }, (_, i) => <i key={i} data-on={i / 10 <= left || undefined} data-ten={i % 5 === 0 || undefined} />)}</span>
    <b>{Math.round(left * 100)}</b>
  </span>
);

/** Told apart by outline first, like the symbols on a chart, and then by a faint tint. */
const HEADS: Record<string, { d: string; hue: number; eye: number }> = {
  Iris: { d: "M16 2a14 14 0 1 0 0 28a14 14 0 1 0 0-28z", hue: 45, eye: 16 },
  Otto: { d: "M3 3h26v26h-26z", hue: 235, eye: 16 },
  Nora: { d: "M9 2.5h14l7 13.5l-7 13.5h-14l-7-13.5z", hue: 165, eye: 16 },
  Milo: { d: "M3 29v-13a13 13 0 0 1 26 0v13z", hue: 330, eye: 17 },
};
const Face = ({ bot, size, busy }: { bot: string; size: number; busy?: boolean }) => {
  const h = HEADS[bot] ?? HEADS.Iris!;
  return (
    <svg className="ins-face k-face" width={size} height={size} viewBox="0 0 32 32" role="img" aria-label={bot} data-busy={busy || undefined} style={{ "--s": `${size}px`, "--hue": h.hue } as CSSProperties}>
      <path d={h.d} />
      <g><path className="ins-eyes" d={`M12 ${h.eye - 3.5}v7M20 ${h.eye - 3.5}v7`} /></g>
    </svg>
  );
};

export default {
  id: "instrumento",
  name: "Instrumento",
  term: "technical UI, instrument panel, blueprint, tabular figures",
  line: "Líneas finas, medidas exactas y una sola luz. La calma de una cabina en crucero, sin disfraz de nave.",
  native: "dark",
  layout: "flat",
  thesis:
    "Un buen tablero de avión no parece futurista, parece ordenado. Casi todo está apagado, cada raya mide algo y lo único encendido es lo que necesita una decisión. Aquí no hay tarjetas: hay regiones separadas por líneas de 1 px sobre un módulo de 8. En el inicio hay un único instrumento, el arco de las horas, que marca la hora real de tu computador y cuándo se movió por última vez cada sesión.",
  levers: [
    { name: "Un módulo de 8 px que se nota", what: "Filas de 32, barra de 48, lateral de 248, columna de 624. La línea de 48 px cruza lateral, chat y panel a la misma altura.", why: "El ojo no mide, pero nota cuando tres líneas que deberían coincidir difieren en 2 px. La sensación de precisión sale de ahí, no de los adornos." },
    { name: "Líneas en vez de tarjetas", what: "Bordes de 1 px y esquinas de 2 a 4 px. Sin sombras, salvo en lo que flota: menús y dialogs. Los bordes de lo que se puede tocar pasan de 3:1; los que solo separan son mucho más tenues.", why: "Una tarjeta gasta fondo, borde, sombra y margen para decir que algo está junto. Una línea lo dice con un píxel. Dos fuerzas de línea bastan para distinguir un campo de un separador." },
    { name: "Se marca una sola esquina", what: "Cada región tiene su esquina superior izquierda más brillante, 10 px por lado: el origen, como el cero de un plano. En lo que espera tu respuesta, esa esquina se enciende.", why: "Las cuatro esquinas en todas partes son el adorno típico de película. Una sola dice dónde empieza a leerse y puede llevar un estado." },
    { name: "Cada raya mide algo", what: "Junto a «Worked for 4m 12s» hay una regla donde cada raya son 10 segundos. La cuota son 11 rayas, una cada 10 %. High enciende 3 de 4. En el arco, una raya son 5 minutos.", why: "Es la diferencia entre un instrumento y un disfraz. La prueba es simple: si borro la raya, ¿pierdo un dato? Si no, sobra." },
    { name: "La mono, solo para medir", what: "Martian Mono angosta en horas, duraciones, cuotas y direcciones. Lo que se lee va en Host Grotesk, incluidos los precios, que ya trae cifras del mismo ancho.", why: "En una mono todas las letras ocupan lo mismo: ideal para columnas de números, lento para párrafos. Además su cero lleva una barra, normal en un tablero y rara en un menú. Usarla en todo es el atajo que hace que un estilo parezca terminal." },
    { name: "Una luz, un significado", what: "El color de señal aparece solo en lo que te espera o se acaba. Lo que falló es rojo y además es una cruz. El botón principal es blanco hielo.", why: "Si el ámbar también decorara títulos, dejaría de avisar. La forma distinta sirve a quien no distingue bien los colores." },
  ],
  wins: ["Cabe mucha información y sigue tranquila, porque las líneas casi no pesan", "Cuota, tiempo y esfuerzo se comparan de un vistazo sin abrir nada", "Barata: no usa blur, sombras grandes ni shaders", "En claro es un estilo propio, papel de dibujo técnico con tinta azul"],
  risks: ["Puede sentirse fría o «para ingenieros». Para alguien que lleva un café, el tono de los textos y los bots tienen que compensar", "Está a un paso del cliché: con brillo, mayúsculas espaciadas o rayas sin dato, se vuelve decorado de ciencia ficción", "No perdona errores: con todo tan recto, un ícono corrido 1 px se ve", "Las líneas de 1 px pierden nitidez con un zoom de 110 % o 125 %", "El arco usa el espacio más visible del inicio. Si solo tienes una sesión al día, dirá poco más que la hora"],
  where: "La regla de duración, la cuota en rayas y las cifras tabulares sirven en cualquier estilo. El arco de las horas puede vivir solo, como vista de Rutinas.",
  refs: [
    { label: "Oxide: una consola técnica que se usa de verdad, con líneas y cifras alineadas", url: "https://oxide.computer", shot: "futuristic/oxide-utilization.png" },
    { label: "Teenage Engineering TP-7: casi todo apagado y una luz roja", url: "https://teenage.engineering/products/tp-7", shot: "futuristic/teenage-tp7.png" },
    { label: "Warp: marcas de registro donde se cruzan las líneas", url: "https://www.warp.dev", shot: "futuristic/warp.png" },
    { label: "El contraejemplo: brillo, radar y datos inventados", shot: "futuristic/gridcn-tron.png" },
  ],
  variants: [
    { key: "senal", label: "Señal", options: [{ id: "ambar", label: "Ámbar" }, { id: "cian", label: "Cian" }, { id: "menta", label: "Menta" }, { id: "lila", label: "Lila" }] },
    { key: "reticula", label: "Retícula", options: [{ id: "ninguna", label: "Ninguna" }, { id: "marcas", label: "Marcas" }, { id: "milimetrada", label: "Milimetrada" }], initial: "marcas" },
  ],
  slots: { Canvas, Working, Quota, Face },
  swatches: { light: ["#e6edef", "#f4f8f9", "#638295", "#152b3b", "#995600"], dark: ["#142026", "#1b272f", "#687c86", "#e8f2f5", "#f1b04f"] },
} satisfies Direction;
