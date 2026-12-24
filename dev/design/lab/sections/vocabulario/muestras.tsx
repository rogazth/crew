import { ArrowUp, Bot, Check, Clock, FileText, Folder, Globe, MoreHorizontal, Paperclip, Search, Settings } from "lucide-react";
import { useEffect, useRef, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { useLabTheme } from "../../store";
import { Ventana } from "../decisiones/Ventana";
import type { Lugar } from "../decisiones/reglas";

/* Una miniatura por término. Todas usan las mismas piezas de Crew, para que lo único distinto sea lo que se explica. */

type Ver<T> = ComponentType<{ v: T; n: number }>;
export type Muestra =
  /** `n` cambia con cada "Repetir": sirve de key para volver a lanzar el movimiento. */
  | { tipo: "con"; Ver: Ver<boolean>; rotulos?: [string, string]; repite?: boolean; pista?: string }
  | { tipo: "rango"; Ver: Ver<number>; rotulo: string; min: number; max: number; paso: number; inicial: number; unidad?: string; repite?: boolean }
  | { tipo: "opciones"; Ver: Ver<string>; opciones: { id: string; label: string }[] };

const con = (Ver: Ver<boolean>, extra: Partial<Extract<Muestra, { tipo: "con" }>> = {}): Muestra => ({ tipo: "con", Ver, ...extra });
const rango = (rotulo: string, [min, max, paso, inicial]: [number, number, number, number], Ver: Ver<number>, extra: Partial<Extract<Muestra, { tipo: "rango" }>> = {}): Muestra => ({ tipo: "rango", rotulo, min, max, paso, inicial, Ver, ...extra });
const css = (o: Record<string, string | number | undefined>) => o as CSSProperties;

/* Piezas */
const MenuCaja = ({ style, className = "" }: { style?: CSSProperties; className?: string }) => (
  <div className={`w-menu ${className}`} style={style}><span><Paperclip />Files</span><span data-on><Globe />Browser</span><span><Bot />New bot</span></div>
);
const Caja = ({ children, style, className = "" }: { children: ReactNode; style?: CSSProperties; className?: string }) => <div className={`w-caja ${className}`} style={style}>{children}</div>;
const Texto = ({ n = 3 }: { n?: number }) => <div className="w-lineas">{[96, 88, 74, 92, 60].slice(0, n).map((w, i) => <i key={i} style={{ width: `${w}%` }} />)}</div>;
const SESIONES = [["Winter menu page", "2m"], ["Reply to suppliers", "1h"], ["December invoices", "3h"], ["Photos for the window", "Mon"], ["Opening hours", "Sat"], ["Booking form", "Fri"], ["New supplier costs", "Fri"], ["Table plan", "Thu"]] as const;

/* Profundidad */
export const elevacion = rango("Altura", [0, 4, 1, 2], ({ v }) => {
  const oscuro = useLabTheme() === "dark";
  return <div className="w-fondo-lineas"><Texto n={5} /><MenuCaja style={css({ background: oscuro ? `color-mix(in oklab, #fff ${3 + v * 3.2}%, #1d1d1f)` : undefined, boxShadow: v ? `0 0 0 1px var(--e-linea), 0 ${v * 1.5}px ${v * 3}px rgb(0 0 0 / ${0.05 + v * 0.012}), 0 ${v * 7}px ${v * 15}px -${v * 2}px rgb(0 0 0 / ${0.1 + v * 0.05})` : "0 0 0 1px var(--e-linea)" })} /></div>;
});
export const sombra = con(({ v }) => <div className="w-claro" data-medio><MenuCaja style={{ boxShadow: v ? "0 0 0 1px var(--e-linea), 0 2px 4px rgb(0 0 0 / .1), 0 18px 36px -10px rgb(0 0 0 / .4)" : "3px 5px 6px rgb(0 0 0 / .6)" }} /></div>, { rotulos: ["Una, dura", "Dos, suaves"] });
export const capas = con(({ v }) => <div className="w-ventanita" data-capas={v || undefined}><aside><Texto n={4} /></aside><main><Texto n={2} /><Caja><Texto n={2} /></Caja></main></div>);
export const velo = rango("Oscuridad", [0, 70, 5, 40], ({ v }) => <div className="w-fondo-lineas"><Texto n={5} /><b className="w-velo" style={{ background: `rgb(0 0 0 / ${v / 100})` }} /><Caja className="w-flota"><strong>New bot</strong><Texto n={2} /></Caja></div>, { unidad: " %" });
export const contorno = con(({ v }) => <div className="w-claro"><Caja style={{ boxShadow: v ? "0 0 0 1px var(--e-linea)" : "none", background: "var(--e-casi)" }}><div className="w-archivo"><FileText /><span><strong>winter-menu.xlsx</strong><small>Saved 2 minutes ago</small></span></div></Caja></div>);

/* Forma */
export const radio = rango("Radio", [0, 24, 1, 12], ({ v }) => <Caja className="w-dialogito" style={{ borderRadius: v }}><strong>Delete session?</strong><Texto n={2} /><footer><button type="button" className="w-boton" style={{ borderRadius: v * 0.7 }}>Cancel</button><button type="button" className="w-boton" data-main style={{ borderRadius: v * 0.7 }}>Delete</button></footer></Caja>, { unidad: " px" });
export const concentricas = con(({ v }) => <div className="w-concentrica"><div style={{ borderRadius: v ? 16 : 28 }}><ArrowUp /></div></div>, { rotulos: ["Misma curva", "Concéntricas"] });
export const trazo = rango("Trazo", [1, 3, 0.25, 1.75], ({ v }) => <div className="w-iconos" style={css({ "--trazo": v })}><span><Search />Search</span><span><Clock />Routines</span><span><Folder />Files</span><span><Settings />Settings</span></div>, { unidad: " px" });
export const optica = con(({ v }) => <div className="w-optica"><svg viewBox="0 0 96 96" aria-hidden><circle cx="48" cy="48" r="44" /><path d="M36 30 L36 66 L66 48 Z" transform={v ? "translate(1.5 0)" : "translate(-3 0)"} /></svg></div>, { rotulos: ["Con regla", "A ojo"] });

/* Color */
const luz = (c: number) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const razon = (a: number, b: number) => { const [x, y] = [luz(a), luz(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };
export const contraste = rango("Tinta", [10, 100, 1, 34], ({ v }) => {
  const oscuro = useLabTheme() === "dark";
  const fondo = oscuro ? 29 : 255;
  const gris = Math.round(oscuro ? 29 + v * 2.1 : 255 - v * 2.3);
  const r = razon(gris, fondo);
  return <Caja className="w-contraste" style={{ background: `rgb(${fondo} ${fondo} ${fondo})` }}><p style={{ color: `rgb(${gris} ${gris} ${gris})` }}>The page is ready. Two prices were out of date.</p><b data-pasa={r >= 4.5 || undefined}>{r.toFixed(1)}<span>{r >= 7 ? "Se lee muy bien" : r >= 4.5 ? "Se lee bien" : r >= 3 ? "Solo para letra grande" : "No llega"}</span></b></Caja>;
}, { unidad: " %" });
export const acento = con(({ v }) => <Caja className="w-dialogito"><strong>Iris wants to publish</strong><Texto n={1} /><footer><button type="button" className="w-boton" data-tinte={v ? undefined : ""}>Deny</button><button type="button" className="w-boton" data-tinte={v ? undefined : ""}>Always allow</button><button type="button" className="w-boton" data-tinte="">Allow</button></footer></Caja>, { rotulos: ["En todo", "En lo principal"] });
export const estado = con(({ v }) => <div className="w-lista" data-ancha>{([["Winter menu page", "#d98200", "needs you"], ["Booking form error", "#dd3b2a", "failed"], ["December invoices", "#2f7de1", "unread"]] as const).map(([t, c, q]) => <span key={t}>{t}<small>{v ? q : ""}</small><u style={{ background: v ? c : "#2f7de1" }} /></span>)}</div>, { rotulos: ["Todo azul", "Cada uno el suyo"] });
export const saturacion = rango("Saturación", [0, 100, 1, 45], ({ v }) => <div className="w-caras">{[["Iris", 20], ["Otto", 220], ["Nora", 155]].map(([t, h]) => <span key={t}><i style={{ background: `oklch(.76 ${(v / 100) * 0.2} ${h})` }} />{t}</span>)}</div>, { unidad: " %" });
export const temperatura = rango("De frío a cálido", [-10, 10, 1, 5], ({ v }) => {
  const oscuro = useLabTheme() === "dark";
  const tono = (l: number) => `oklch(${oscuro ? 1.17 - l : l} ${Math.abs(v) * 0.0022} ${v < 0 ? 250 : 85})`;
  return <div className="w-ventanita" style={{ background: tono(0.985) }}><aside style={{ background: tono(0.93) }}><Texto n={4} /></aside><main><Texto n={2} /><Caja style={{ background: tono(0.955) }}><Texto n={2} /></Caja></main></div>;
});

/* Letra */
export const jerarquia = con(({ v }) => <div className="w-lista" data-ancha data-plana={v ? undefined : ""}>{SESIONES.slice(0, 4).map(([t, h]) => <span key={t}>{t}<small>{h}</small></span>)}</div>, { rotulos: ["Plana", "Con jerarquía"] });
export const peso = rango("Peso", [400, 700, 10, 550], ({ v }) => <div className="w-letra" style={{ fontWeight: v }}>Winter menu</div>);
export const escala = rango("Salto", [1, 2.2, 0.05, 1.6], ({ v }) => <div className="w-escala"><b style={{ fontSize: 14 * v }}>General</b><span>Appearance</span><small>Theme, text size, language</small></div>, { unidad: " veces" });
export const interlineado = rango("Interlineado", [1, 2, 0.05, 1.5], ({ v }) => <p className="w-parrafo" style={{ lineHeight: v }}>The page is ready. 30 of the 32 prices already matched. These two were out of date on the site, so I used the spreadsheet.</p>);
export const tracking = rango("Espacio", [-6, 10, 1, -3], ({ v }) => <div className="w-letra" style={{ letterSpacing: `${v / 100}em` }}>Winter menu</div>, { unidad: " %" });
export const cifras = con(({ v }) => <div className="w-cifras" style={{ fontVariantNumeric: v ? "tabular-nums" : "proportional-nums" }}>{["11:11:41", "08:40:26", "17:31:11", "20:08:54"].map((t) => <span key={t}>{t}</span>)}</div>);
export const familia: Muestra = { tipo: "opciones", opciones: [{ id: '"Instrument Sans"', label: "Sans" }, { id: '"Newsreader"', label: "Serif" }, { id: '"Geist Mono"', label: "Mono" }], Ver: ({ v }) => <div className="w-familia" style={{ fontFamily: v }}><b>Winter menu</b><span>30 of the 32 prices matched.</span></div> };

/* Espacio */
export const densidad = rango("Alto de fila", [20, 44, 1, 28], ({ v }) => <div className="w-lista" data-corta style={css({ "--fila": `${v}px` })}>{SESIONES.map(([t, h]) => <span key={t}>{t}<small>{h}</small></span>)}</div>, { unidad: " px" });
export const aire = rango("Aire", [2, 30, 1, 16], ({ v }) => <Caja style={{ padding: v }}><div className="w-aire"><strong>Iris wants to publish</strong><Texto n={2} /><button type="button" className="w-boton" data-main>Allow</button></div></Caja>, { unidad: " px" });
export const proximidad = con(({ v }) => <div className="w-campos" data-junto={v || undefined}>{["Name", "Model", "Permissions"].map((t) => <span key={t}><small>{t}</small><i /></span>)}</div>);
export const alineacion = con(({ v }) => <div className="w-alineada" data-si={v || undefined}><strong>Services</strong><span><Globe />Web server</span><span><FileText />Watcher</span><em>2 running</em></div>);
export const foco = con(({ v }) => <div className="w-foco" data-si={v || undefined}><b>What are we working on?</b><div /><span><i /><i /><i /></span></div>);

/* Movimiento */
export const duracion = rango("Duración", [80, 900, 20, 200], ({ v, n }) => <div className="w-escenario"><button type="button" className="w-boton">Model</button><MenuCaja key={n} className="w-entra" style={css({ "--dur": `${v}ms` })} /></div>, { unidad: " ms", repite: true });
export const curva = con(({ v, n }) => <div className="w-carril"><span><i key={n} style={{ animationTimingFunction: v ? "cubic-bezier(.16,1,.3,1)" : "linear" }} /></span><svg viewBox="0 0 100 60" aria-hidden><path d={v ? "M2 58 C 18 2, 32 2, 98 2" : "M2 58 L 98 2"} /></svg></div>, { rotulos: ["Lineal", "Frena al llegar"], repite: true });
export const muelle = rango("Rebote", [0, 10, 1, 4], ({ v, n }) => <div className="w-muelle"><div key={n} style={css({ "--curva": `cubic-bezier(.34, ${1 + v * 0.2}, .64, 1)` })}><Check /></div></div>, { repite: true });
export const origen = con(({ v, n }) => <div className="w-escenario"><button type="button" className="w-boton">Model</button><MenuCaja key={n} className="w-entra" style={css({ "--dur": "420ms", "--desde": ".5", transformOrigin: v ? "24px calc(100% + 14px)" : "center" })} /></div>, { rotulos: ["Del centro", "Del botón"], repite: true });
export const salto = con(({ v }) => <div className="w-lista" data-ancha data-salto={v ? undefined : ""} data-pasa>{SESIONES.slice(0, 4).map(([t, h]) => <span key={t}><em>{t}</em><small>{h}</small><MoreHorizontal /></span>)}</div>, { rotulos: ["Empuja", "Con su hueco"], pista: "Pasa el ratón por las filas" });

/* Textura */
export const grano = rango("Grano", [0, 60, 2, 24], ({ v }) => <div className="w-lleno" data-de="grano"><svg aria-hidden style={{ opacity: v / 100 }}><filter id="w-grano"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch" /><feColorMatrix type="saturate" values="0" /></filter><rect width="100%" height="100%" filter="url(#w-grano)" /></svg></div>, { unidad: " %" });
export const cristal = rango("Desenfoque", [0, 24, 1, 12], ({ v }) => <div className="w-lleno" data-de="cristal"><i /><i /><i /><div style={{ backdropFilter: `blur(${v}px) saturate(1.3)`, WebkitBackdropFilter: `blur(${v}px) saturate(1.3)` }}><strong>Café Norte</strong><Texto n={2} /></div></div>, { unidad: " px" });
export const degradado = con(({ v }) => <div className="w-lleno" style={{ background: v ? "linear-gradient(180deg, #7d93a8, #51677d)" : "#667c92" }} />);
export const trama = con(({ v }) => <Trama si={v} />, { rotulos: ["Liso", "Con trama"] });
function Trama({ si }: { si: boolean }) {
  const lienzo = useRef<HTMLCanvasElement>(null);
  const tema = useLabTheme();
  useEffect(() => {
    const c = lienzo.current!, W = 132, H = 70;
    c.width = W; c.height = H;
    const g = c.getContext("2d")!, img = g.createImageData(W, H);
    const M = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const [tinta, papel] = tema === "dark" ? [[205, 214, 224], [32, 36, 42]] : [[58, 78, 102], [238, 239, 236]];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const luzAqui = Math.max(0, Math.min(1, 1.12 - Math.hypot(x - W * 0.68, (y - H * 0.95) * 1.15) / 84));
      const k = si ? (luzAqui > (M[(y % 4) * 4 + (x % 4)]! + 0.5) / 16 ? 1 : 0) : luzAqui;
      for (let i = 0; i < 3; i++) img.data[(y * W + x) * 4 + i] = papel![i]! + (tinta![i]! - papel![i]!) * k;
      img.data[(y * W + x) * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, [si, tema]);
  return <canvas ref={lienzo} className="w-trama" aria-hidden />;
}
export const resplandor = con(({ v }) => <div className="w-noche"><span style={{ boxShadow: v ? "0 0 6px #7fb2ff, 0 0 26px 4px rgb(90 150 255 / .65)" : "none" }} />Working</div>);

/* Comportamiento */
export const hover = con(({ v }) => <div className="w-lista" data-ancha data-hover={v || undefined}>{SESIONES.slice(0, 4).map(([t, h]) => <span key={t}>{t}<small>{h}</small></span>)}</div>, { pista: "Pasa el ratón por las filas" });
export const pulsar = con(({ v }) => <button type="button" className="w-boton" data-main data-grande data-cede={v || undefined}>Allow</button>, { pista: "Púlsalo" });
export const focoTeclado = con(({ v }) => <div className="w-foco-teclado"><button type="button" className="w-boton">Deny</button><button type="button" className="w-boton" style={{ outline: v ? "2px solid var(--e-acento)" : "none", outlineOffset: 2 }}>Allow</button></div>);
export const esqueleto = con(({ v }) => <Caja className="w-esqueleto">{v ? <><i data-cara /><span><i style={{ width: "46%" }} /><i /><i style={{ width: "82%" }} /></span></> : null}</Caja>);
export const affordance = con(({ v }) => <div className="w-affordance"><strong>winter-menu.xlsx</strong>{v ? <button type="button" className="w-boton">Open</button> : <span>Open</span>}</div>);

/* Contenedores */
const lugar = (l: Lugar) => con(({ v }) => <div className="w-ventana"><Ventana lugar={v ? l : "nada"} dibujo={l === "aviso" ? "deshacer" : undefined} titulo={l === "aviso" ? "Session deleted" : undefined} /></div>, { rotulos: ["Cerrado", "Abierto"] });
export const dialogo = lugar("dialogo");
export const popover = lugar("popover");
export const panel = lugar("panel");
export const pestana = lugar("pestana");
export const aviso = lugar("aviso");
