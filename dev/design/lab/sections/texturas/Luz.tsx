import { useState } from "react";
import { Copy, Range } from "../../ui/ui";
import { BenchTabs } from ".";
import { Bench, Chips, useDrag } from "./shared";

const PRESETS = {
  ventana: { colors: ["#ffe3b8", "#d6e2ea", "#f6f2ea"], base: "#e9ebea", size: 78, grain: 0.22 },
  bosque: { colors: ["#7fa38c", "#2f5a53", "#c9d3b0"], base: "#1f3a37", size: 80, grain: 0.35 },
  brasa: { colors: ["#e07a4a", "#7c2f33", "#f0c08a"], base: "#2a1a1d", size: 74, grain: 0.4 },
  marea: { colors: ["#5f9fc4", "#1f4c78", "#b9dbe0"], base: "#15304a", size: 84, grain: 0.3 },
  hueso: { colors: ["#ffffff", "#d8d4cc", "#efeae1"], base: "#e2ded6", size: 90, grain: 0.28 },
};
const grain = (freq: number) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><rect width="220" height="220" filter="url(#n)"/></svg>`)}")`;

export function Luz() {
  const [preset, setPreset] = useState<keyof typeof PRESETS | undefined>("ventana");
  const [s, setS] = useState(PRESETS.ventana);
  const [freq, setFreq] = useState(0.8);
  const a = useDrag(14, 8), b = useDrag(70, 24), c = useDrag(44, 72);
  const spots = [a, b, c];
  const set = (p: Partial<typeof s>) => { setS((x) => ({ ...x, ...p })); setPreset(undefined); };
  const layers = spots.map((p, i) => `radial-gradient(circle at ${p.at.x.toFixed(0)}% ${p.at.y.toFixed(0)}%, ${s.colors[i]} 0%, transparent ${s.size}%)`).join(",\n  ");
  const css = `background:\n  ${layers},\n  ${s.base};`;
  return (
    <Bench
      top={<BenchTabs />}
      stage={
        <>
          <div style={{ position: "absolute", inset: 0, background: `${layers.replace(/\n/g, "")}, ${s.base}` }} />
          <div style={{ position: "absolute", inset: 0, background: grain(freq), opacity: s.grain, mixBlendMode: "overlay" }} />
          {spots.map((p, i) => <button key={i} type="button" aria-label={`Luz ${i + 1}`} className="t-drag" {...p.props} style={{ left: `${p.at.x}%`, top: `${p.at.y}%`, width: 26, height: 26, margin: -13, borderRadius: 99, border: "2px solid #fff", background: s.colors[i], boxShadow: "0 1px 6px rgb(0 0 0 / .35)", padding: 0 }} />)}
        </>
      }
    >
      <section><h2 className="l-h2">Luz y grano</h2><p>Un degradado con dos o tres colores vecinos, visto a través de un ruido fino. Arrastra las luces. Se busca como grainy gradient o mesh gradient.</p></section>
      <section><h3 className="l-h3">Ambientes</h3><Chips label="Ambientes" value={preset} options={[{ id: "ventana", label: "Ventana" }, { id: "hueso", label: "Hueso" }, { id: "bosque", label: "Bosque" }, { id: "marea", label: "Marea" }, { id: "brasa", label: "Brasa" }]} onPick={(id) => { setS(PRESETS[id]); setPreset(id); }} /></section>
      <section>
        <Range label="Grano" value={s.grain} min={0} max={1} step={0.02} onChange={(grain) => set({ grain })} />
        <p>Llévalo a cero y mira las zonas oscuras: aparecen escalones, porque la pantalla solo tiene 256 tonos por color. El grano los esconde y de paso quita lo plástico.</p>
        <Range label="Finura" value={freq} min={0.3} max={1.6} step={0.05} onChange={setFreq} />
        <Range label="Alcance de cada luz" value={s.size} min={20} max={120} unit=" %" onChange={(size) => set({ size })} />
      </section>
      <section><div className="t-colors" style={{ flexWrap: "wrap" }}>{s.colors.map((v, i) => <label key={i}><input type="color" value={v} onChange={(e) => set({ colors: s.colors.map((o, k) => (k === i ? e.target.value : o)) })} />Luz {i + 1}</label>)}<label><input type="color" value={s.base} onChange={(e) => set({ base: e.target.value })} />Fondo</label></div><p>Con tonos vecinos parece luz. Con tonos opuestos aparece un gris sucio en el cruce, o el morado de siempre.</p></section>
      <section><pre className="l-code">{css}</pre><div><Copy text={css} label="Copiar CSS" /></div></section>
    </Bench>
  );
}
