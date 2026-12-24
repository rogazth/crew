import { useMemo, useRef, useState } from "react";
import firs from "../../../art/firs.jpg";
import trama from "../../directions/trama";
import { DITHER, rgb, type DitherOptions, type Pattern } from "../../gfx/dither";
import { Dither } from "../../gfx/Dither";
import { Crew } from "../../scene/Crew";
import { useLabTheme } from "../../store";
import type { Direction } from "../../types";
import { Copy, Mark, Range, Seg } from "../../ui/ui";
import { BenchTabs } from ".";
import { Bench, Chips, PICTURES, Pictures } from "./shared";

const PATTERN: { id: Pattern; label: string; why: string }[] = [
  { id: "malla", label: "Malla", why: "Cada celda se prende o se apaga según una tabla de 8 por 8 (Bayer). Entre celdas se ve el papel, como una pantalla mirada de cerca. Es la de tu captura de Sessions." },
  { id: "bayer", label: "Póster", why: "La misma tabla, pero en vez de apagar celdas redondea cada color a pocos tonos. Se lee como un póster o un videojuego antiguo." },
  { id: "puntos", label: "Puntos", why: "Halftone: puntos en panal que crecen con la luz. Es la trama de las revistas, se siente impresa y amable." },
  { id: "lineas", label: "Líneas", why: "Una línea por fila que engorda con la luz, como el grabado de un billete. Muy elegante con una sola tinta." },
  { id: "ascii", label: "ASCII", why: "Cada celda es una letra más o menos densa. Dice terminal muy fuerte: bien para developers, raro para los demás." },
  { id: "grano", label: "Grano", why: "Ruido fino sobre la imagen intacta. No dibuja nada: quita la sensación de plástico y evita las bandas en degradados." },
];
const RECIPES: { id: string; label: string; src?: string; set: Partial<DitherOptions>; paper: string; ink?: string }[] = [
  { id: "sessions", label: "Pantalla", set: { pattern: "malla", cell: 3, contrast: 1.45, brightness: 0.1, saturation: 1.25, invert: false }, paper: "#141415" },
  { id: "grabado", label: "Grabado", src: PICTURES[4]![1], set: { pattern: "lineas", cell: 6, contrast: 1.5, brightness: 0.05, invert: true }, paper: "#f3f1ec", ink: "#23303c" },
  { id: "diario", label: "Diario", src: PICTURES[2]![1], set: { pattern: "puntos", cell: 5, contrast: 1.4, brightness: 0.1, invert: true }, paper: "#f6f6f4", ink: "#1c1c1e" },
  { id: "riso", label: "Riso", src: PICTURES[3]![1], set: { pattern: "puntos", cell: 7, contrast: 1.2, brightness: 0.1, saturation: 1.5, invert: true }, paper: "#fffdf8" },
  { id: "arcade", label: "Arcade", src: PICTURES[1]![1], set: { pattern: "bayer", cell: 5, levels: 4, contrast: 1.35, brightness: 0.05, saturation: 1.5 }, paper: "#101014" },
  { id: "pelicula", label: "Película", src: PICTURES[6]![1], set: { pattern: "grano", cell: 3, levels: 5, contrast: 1.05, saturation: 0.85 }, paper: "#111111" },
  { id: "noche", label: "Noche", src: PICTURES[1]![1], set: { pattern: "malla", cell: 4, contrast: 1.6, brightness: 0.02, invert: false }, paper: "#0c1420", ink: "#c8dcf2" },
];

export function Trama() {
  const theme = useLabTheme();
  const [src, setSrc] = useState(firs);
  const [o, setO] = useState<DitherOptions>({ ...DITHER, ...RECIPES[0]!.set, focus: [0.5, 0.1], zoom: 1.1 });
  const [paper, setPaper] = useState("#141415");
  const [ink, setInk] = useState<string | null>(null);
  const [recipe, setRecipe] = useState<string | undefined>("sessions");
  const [on, setOn] = useState<"sola" | "crew">("sola");
  const stage = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<DitherOptions>) => { setO((p) => ({ ...p, ...patch })); setRecipe(undefined); };
  const full: DitherOptions = useMemo(() => ({ ...o, paper: rgb(paper), ink: ink ? rgb(ink) : null }), [o, paper, ink]);
  // The same texture inside the app: only its canvas changes, and the sheet takes the paper's colour.
  const dressed = useMemo<Direction>(() => ({ ...trama, slots: { ...trama.slots, Canvas: ({ view }) => (view === "start" ? <Dither className="trama-pic" src={src} live {...full} /> : null) } }), [src, full]);
  const save = () => { const c = stage.current?.querySelector("canvas"); if (!c) return; const a = document.createElement("a"); a.download = "trama.png"; a.href = c.toDataURL("image/png"); a.click(); };
  return (
    <Bench
      top={<><BenchTabs /><Seg label="Dónde" value={on} onChange={setOn} options={[{ id: "sola", label: "Sola" }, { id: "crew", label: "En Crew" }]} /></>}
      stage={<div ref={stage} style={{ position: "absolute", inset: 0 }}>{on === "sola" ? <Dither src={src} live {...full} /> : <Crew direction={dressed} theme={theme} view="start" live />}</div>}
    >
      <section><h2 className="l-h2">Trama</h2><p>Pintar con pocos colores repartiendo celdas. De lejos el ojo las mezcla y ve tonos que no existen. Se busca como dithering o halftone.</p><Mark id={`trama:${recipe ?? "propia"}`} title={`Trama ${RECIPES.find((r) => r.id === recipe)?.label ?? "propia"}`} /></section>
      <section><h3 className="l-h3">Recetas</h3><Chips label="Recetas" value={recipe} options={RECIPES} onPick={(id) => { const r = RECIPES.find((x) => x.id === id)!; setO({ ...DITHER, focus: [0.5, 0.1], zoom: 1.1, ...r.set }); setPaper(r.paper); setInk(r.ink ?? null); if (r.src) setSrc(r.src); setRecipe(id); }} /></section>
      <section><h3 className="l-h3">Imagen</h3><Pictures value={src} onChange={setSrc} /></section>
      <section><h3 className="l-h3">Patrón</h3><Chips label="Patrón" value={o.pattern} options={PATTERN} onPick={(pattern) => set({ pattern })} /><p>{PATTERN.find((p) => p.id === o.pattern)!.why}</p></section>
      <section>
        <Range label="Tamaño de la celda" value={o.cell} min={1} max={14} unit=" px" onChange={(cell) => set({ cell })} />
        {(o.pattern === "bayer" || o.pattern === "grano") && <Range label={o.pattern === "grano" ? "Finura del grano" : "Tonos por color"} value={o.levels} min={2} max={16} onChange={(levels) => set({ levels })} />}
        <Range label="Contraste" value={o.contrast} min={0.6} max={2.4} step={0.05} onChange={(contrast) => set({ contrast })} />
        <Range label="Brillo" value={o.brightness} min={-0.4} max={0.4} step={0.02} onChange={(brightness) => set({ brightness })} />
        <Range label="Color" value={o.saturation} min={0} max={2} step={0.05} onChange={(saturation) => set({ saturation })} />
        <Range label="Acercar" value={o.zoom} min={1} max={3} step={0.05} onChange={(zoom) => set({ zoom })} />
        <Range label="Deriva" value={o.drift} min={0} max={40} unit=" px" onChange={(drift) => set({ drift })} />
        <p>Deriva mueve la imagen muy lento por debajo de la trama. Rápido, titila: ese es el error más común de este estilo.</p>
      </section>
      <section>
        <div className="t-colors">
          <label><input type="color" value={paper} onChange={(e) => { setPaper(e.target.value); setRecipe(undefined); }} />Papel</label>
          <label><input type="color" value={ink ?? "#223040"} onChange={(e) => { setInk(e.target.value); setRecipe(undefined); }} />Tinta</label>
        </div>
        <label className="t-check"><input type="checkbox" checked={!!ink} onChange={(e) => setInk(e.target.checked ? "#223040" : null)} />Una sola tinta</label>
        <label className="t-check"><input type="checkbox" checked={o.invert} onChange={(e) => set({ invert: e.target.checked })} />Tinta en las sombras (papel claro)</label>
      </section>
      <section style={{ display: "flex", gap: 8 }}><button type="button" className="l-btn" onClick={save}>Descargar PNG</button><Copy text={JSON.stringify({ ...o, paper, ink }, null, 2)} label="Copiar ajustes" /></section>
    </Bench>
  );
}
