import { useState } from "react";
import { ArrowUp, Pause, Plus } from "lucide-react";
import { Copy, Range } from "../../ui/ui";
import { BenchTabs } from ".";
import { Bench, Chips } from "./shared";

const PRESETS = {
  porcelana: { l: 91, c: 0.004, h: 250, d: 6, blur: 14, k: 0.55, edge: 0.35 },
  arcilla: { l: 84, c: 0.022, h: 60, d: 7, blur: 16, k: 0.6, edge: 0.4 },
  pizarra: { l: 32, c: 0.012, h: 250, d: 6, blur: 14, k: 0.7, edge: 0.45 },
  dosmilveinte: { l: 92, c: 0.012, h: 270, d: 14, blur: 34, k: 0.45, edge: 0 },
};
type Soft = (typeof PRESETS)["porcelana"];

/** One material, one light: everything on the stage comes out of the same six numbers. */
export function Relieve() {
  const [s, setS] = useState<Soft>(PRESETS.porcelana);
  const [preset, setPreset] = useState<keyof typeof PRESETS | undefined>("porcelana");
  const [down, setDown] = useState<string>();
  const [tab, setTab] = useState(0);
  const set = (p: Partial<Soft>) => { setS((x) => ({ ...x, ...p })); setPreset(undefined); };
  const dark = s.l < 55;
  const col = (l: number, a = 1) => `oklch(${l}% ${s.c} ${s.h} / ${a})`;
  const hi = `oklch(${Math.min(100, s.l + (dark ? 13 : 9))}% ${s.c} ${s.h} / ${Math.min(1, s.k + (dark ? 0 : 0.4))})`;
  const lo = `oklch(${s.l * 0.5}% ${s.c * 2} ${s.h} / ${s.k * (dark ? 0.9 : 0.5)})`;
  const line = `oklch(${dark ? 88 : 30}% ${s.c} ${s.h} / ${s.edge * (dark ? 0.55 : 0.75)})`;
  const ring = s.edge ? `, inset 0 0 0 1px ${line}` : "";
  const up = `${s.d}px ${s.d}px ${s.blur}px ${lo}, ${-s.d}px ${-s.d}px ${s.blur}px ${hi}, inset 0 0 0 0 ${lo}, inset 0 0 0 0 ${hi}${ring}`;
  const inn = `0 0 0 0 ${lo}, 0 0 0 0 ${hi}, inset ${s.d * 0.6}px ${s.d * 0.6}px ${s.blur * 0.7}px ${lo}, inset ${-s.d * 0.6}px ${-s.d * 0.6}px ${s.blur * 0.7}px ${hi}${ring}`;
  const base = { background: col(s.l), color: dark ? "#eceef0" : "#26282b", border: 0, transition: "box-shadow .22s cubic-bezier(.2,.8,.3,1), scale .15s", outlineOffset: 4 } as const;
  const key = (id: string) => ({ onPointerDown: () => setDown(id), onPointerUp: () => setDown(undefined), onPointerLeave: () => setDown(undefined), style: { ...base, boxShadow: down === id ? inn : up, scale: down === id ? "0.985" : "1" } });
  const css = `background: ${col(s.l)};\nbox-shadow:\n  ${s.d}px ${s.d}px ${s.blur}px ${lo},\n  ${-s.d}px ${-s.d}px ${s.blur}px ${hi}${s.edge ? `,\n  inset 0 0 0 1px ${line}` : ""};`;
  return (
    <Bench
      top={<BenchTabs />}
      stage={
        <div style={{ position: "absolute", inset: 0, background: col(s.l), display: "grid", placeItems: "center" }}>
          <div style={{ display: "grid", gap: 40, width: 420 }}>
            <div style={{ ...base, boxShadow: up, borderRadius: 26, padding: 26, display: "grid", gap: 22 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><b style={{ fontWeight: 600, fontSize: 17 }}>Booking emails</b>{(() => { const k = key("pause"); return <button type="button" aria-label="Pause" {...k} style={{ ...k.style, width: 40, height: 40, borderRadius: 14, display: "grid", placeItems: "center", padding: 0 }}><Pause size={17} /></button>; })()}</div>
              <div style={{ ...base, boxShadow: inn, borderRadius: 14, padding: "12px 16px", fontSize: 14 }}>Table for six on Friday?</div>
              <div style={{ ...base, boxShadow: inn, borderRadius: 14, padding: 5, display: "grid", gridTemplateColumns: "1fr 1fr", position: "relative" }}>
                <i style={{ ...base, position: "absolute", top: 5, bottom: 5, left: 5, width: "calc(50% - 5px)", borderRadius: 9, boxShadow: `${s.d * 0.4}px ${s.d * 0.4}px ${s.blur * 0.4}px ${lo}${ring}`, background: col(Math.min(99, s.l + 3)), translate: `${tab * 100}% 0`, transition: "translate .28s cubic-bezier(.22,1,.36,1)" }} />
                {["Auto", "Full access"].map((t, i) => <button key={t} type="button" aria-pressed={tab === i} onClick={() => setTab(i)} style={{ border: 0, background: "none", height: 34, position: "relative", color: base.color }}>{t}</button>)}
              </div>
            </div>
            <div style={{ display: "flex", gap: 24, justifyContent: "center" }}>
              {[["a", <Plus key="p" size={20} />], ["b", <ArrowUp key="u" size={20} />]].map(([id, icon]) => { const k = key(id as string); return <button key={id as string} type="button" aria-label={id === "a" ? "Add" : "Send"} {...k} style={{ ...k.style, width: 62, height: 62, borderRadius: 20, display: "grid", placeItems: "center" }}>{icon}</button>; })}
              {(() => { const k = key("c"); return <button type="button" {...k} style={{ ...k.style, height: 62, borderRadius: 20, padding: "0 30px", fontWeight: 600 }}>Allow</button>; })()}
            </div>
          </div>
        </div>
      }
    >
      <section><h2 className="l-h2">Relieve</h2><p>Un solo material y una sola luz, arriba a la izquierda. Lo que sale se puede apretar. Lo que entra guarda algo. Aprieta los botones: la sombra pasa de afuera hacia adentro sin saltar.</p></section>
      <section><h3 className="l-h3">Material</h3><Chips label="Material" value={preset} options={[{ id: "porcelana", label: "Porcelana" }, { id: "arcilla", label: "Arcilla" }, { id: "pizarra", label: "Pizarra" }, { id: "dosmilveinte", label: "El de 2020" }]} onPick={(id) => { setS(PRESETS[id]); setPreset(id); }} />{preset === "dosmilveinte" && <p>Sombras enormes y ningún borde. Bonito en una captura, pero cuesta saber qué es un botón y ocupa el doble de espacio.</p>}</section>
      <section>
        <Range label="Altura" value={s.d} min={1} max={20} unit=" px" onChange={(d) => set({ d })} />
        <Range label="Suavidad" value={s.blur} min={2} max={50} unit=" px" onChange={(blur) => set({ blur })} />
        <p>La suavidad debería ser algo más del doble de la altura. Menos parece cartón recortado, más parece niebla.</p>
        <Range label="Fuerza de la luz" value={s.k} min={0.1} max={1} step={0.05} onChange={(k) => set({ k })} />
        <Range label="Borde" value={s.edge} min={0} max={1} step={0.05} onChange={(edge) => set({ edge })} />
        <p>El borde es lo que lo salva. Con una línea fina, el control se reconoce aunque la pantalla sea mala o la persona vea poco. La norma pide 3:1.</p>
        <Range label="Claridad del material" value={s.l} min={18} max={96} unit=" %" onChange={(l) => set({ l })} />
        <Range label="Tinte" value={s.h} min={0} max={360} unit="°" onChange={(h) => set({ h, c: Math.max(s.c, 0.02) })} />
      </section>
      <section><pre className="l-code">{css}</pre><div><Copy text={css} label="Copiar CSS" /></div></section>
    </Bench>
  );
}
