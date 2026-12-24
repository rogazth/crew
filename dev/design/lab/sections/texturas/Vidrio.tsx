import { useEffect, useMemo, useState } from "react";
import firs from "../../../art/firs.jpg";
import { loadPicture } from "../../gfx/dither";
import { Copy, Range } from "../../ui/ui";
import { BenchTabs } from ".";
import { Bench, bytes, Chips, luminance, Pictures, ratio, useDrag } from "./shared";

const W = 380, H = 230;
/** The bend of a rounded slab: flat in the middle, steeper toward the edge. Red moves x, green moves y. */
function lensMap(radius: number, rim: number) {
  const c = Object.assign(document.createElement("canvas"), { width: W * 2, height: H * 2 });
  const g = c.getContext("2d")!;
  const img = g.createImageData(W * 2, H * 2);
  for (let y = 0; y < H * 2; y++)
    for (let x = 0; x < W * 2; x++) {
      const px = (x + 0.5) / 2 - W / 2, py = (y + 0.5) / 2 - H / 2;
      const qx = Math.abs(px) - W / 2 + radius, qy = Math.abs(py) - H / 2 + radius;
      const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const depth = -(out + Math.min(Math.max(qx, qy), 0) - radius);
      const t = Math.min(1, Math.max(0, depth / rim));
      const bend = (1 - t) ** 2.2;
      let nx = 0, ny = 0;
      if (out > 0) { nx = (Math.max(qx, 0) / out) * Math.sign(px); ny = (Math.max(qy, 0) / out) * Math.sign(py); }
      else if (qx > qy) nx = Math.sign(px);
      else ny = Math.sign(py);
      const i = (y * W * 2 + x) * 4;
      img.data[i] = 128 - nx * bend * 127; img.data[i + 1] = 128 - ny * bend * 127; img.data[i + 2] = 128; img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  return c.toDataURL();
}
const NOISE = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 1.2 -.2"/></filter><rect width="160" height="160" filter="url(#n)"/></svg>')}")`;
const PRESETS = {
  esmerilado: { blur: 34, sat: 1.7, tint: 0.62, noise: 0.1, bend: 0, rim: 24, edge: 0.5 },
  liquido: { blur: 1, sat: 1.2, tint: 0.14, noise: 0, bend: 120, rim: 46, edge: 0.9 },
  mica: { blur: 60, sat: 1.35, tint: 0.82, noise: 0.06, bend: 0, rim: 24, edge: 0.25 },
  malo: { blur: 6, sat: 1, tint: 0.12, noise: 0, bend: 0, rim: 24, edge: 1 },
};
type Glass = (typeof PRESETS)["esmerilado"];

export function Vidrio() {
  const [src, setSrc] = useState(firs);
  const [g, setG] = useState<Glass>(PRESETS.esmerilado);
  const [preset, setPreset] = useState<keyof typeof PRESETS | undefined>("esmerilado");
  const [dark, setDark] = useState(false);
  const [worst, setWorst] = useState(0);
  const { at, props } = useDrag(24, 44);
  const set = (p: Partial<Glass>) => { setG((x) => ({ ...x, ...p })); setPreset(undefined); };
  const map = useMemo(() => lensMap(26, g.rim), [g.rim]);
  const tint = dark ? "#17181b" : "#ffffff", ink = dark ? "#f4f4f4" : "#17181b";
  // Contrast on the worst spot: the picture under the glass, blurred as the glass blurs it, with the tint on top.
  useEffect(() => {
    let off = false;
    const t = setTimeout(() => void loadPicture(src).then((pic) => {
      if (off) return;
      const c = Object.assign(document.createElement("canvas"), { width: 240, height: 150 });
      const x = c.getContext("2d", { willReadFrequently: true })!;
      const s = Math.max(240 / pic.width, 150 / pic.height);
      x.filter = `blur(${g.blur / 5}px) saturate(${g.sat})`;
      x.drawImage(pic, (240 - pic.width * s) / 2, (150 - pic.height * s) / 2, pic.width * s, pic.height * s);
      const stage = document.querySelector(".t-stage")!.getBoundingClientRect();
      const d = x.getImageData(Math.floor((at.x / 100) * 240), Math.floor((at.y / 100) * 150), Math.max(4, Math.min(200, (W / stage.width) * 240)), Math.max(4, Math.min(120, (H / stage.height) * 150))).data;
      const ti = bytes(tint), il = luminance(...bytes(ink));
      let min = 21;
      for (let i = 0; i < d.length; i += 4) { if (!d[i + 3]) continue; const m = [0, 1, 2].map((k) => d[i + k]! * (1 - g.tint) + ti[k]! * g.tint) as [number, number, number]; min = Math.min(min, ratio(luminance(...m), il)); }
      setWorst(min);
    }), 60);
    return () => { off = true; clearTimeout(t); };
  }, [src, g, at, tint, ink]);
  const filter = `${g.bend ? "url(#t-lens) " : ""}blur(${g.blur}px) saturate(${g.sat})`;
  const css = `background: rgb(${bytes(tint).join(" ")} / ${g.tint});\nbackdrop-filter: blur(${g.blur}px) saturate(${g.sat});\nbox-shadow: inset 0 1px 0 rgb(255 255 255 / ${g.edge}), 0 18px 40px -18px rgb(0 0 0 / .4);`;
  return (
    <Bench
      top={<BenchTabs />}
      stage={
        <>
          <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden><filter id="t-lens" x="0" y="0" width={W} height={H} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB"><feImage href={map} x="0" y="0" width={W} height={H} result="m" /><feDisplacementMap in="SourceGraphic" in2="m" scale={g.bend} xChannelSelector="R" yChannelSelector="G" /></filter></svg>
          <img src={src} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
          <div className="t-drag" {...props} style={{ left: `${at.x}%`, top: `${at.y}%`, width: W, height: H, borderRadius: 26, color: ink, padding: 26, backdropFilter: filter, background: `rgb(${bytes(tint).join(" ")} / ${g.tint})`, boxShadow: `inset 0 1px 0 rgb(255 255 255 / ${g.edge}), inset 0 0 0 1px rgb(255 255 255 / ${g.edge * 0.32}), 0 18px 40px -18px rgb(0 0 0 / .45)` }}>
            <div style={{ position: "absolute", inset: 0, borderRadius: 26, background: NOISE, opacity: g.noise, mixBlendMode: "overlay", pointerEvents: "none" }} />
            <b style={{ fontSize: 20, letterSpacing: "-.02em", fontWeight: 600 }}>Iris wants to publish</b>
            <p style={{ margin: "8px 0 0", lineHeight: 1.5 }}>One page and fourteen photos. Everyone will be able to see it. Arrástrame por la imagen y mira cuándo deja de leerse.</p>
          </div>
        </>
      }
    >
      <section><h2 className="l-h2">Vidrio</h2><p>Esmerilado y líquido se confunden. El esmerilado esconde lo de atrás y solo deja pasar su color. El líquido lo deja ver y lo dobla en el borde, como una lupa.</p></section>
      <section><h3 className="l-h3">Punto de partida</h3><Chips label="Punto de partida" value={preset} options={[{ id: "esmerilado", label: "Esmerilado" }, { id: "liquido", label: "Líquido" }, { id: "mica", label: "Mica" }, { id: "malo", label: "El que se ve barato" }]} onPick={(id) => { setG(PRESETS[id]); setPreset(id); }} />{preset === "malo" && <p>Poco desenfoque y poco tinte: se ve todo lo de atrás y encima el texto. Es el que da mala fama al vidrio.</p>}</section>
      <section><h3 className="l-h3">Texto en el peor punto</h3><div className="t-meter" data-ok={worst >= 4.5}><b>{worst.toFixed(1)}:1</b><span className="l-dim l-small">{worst >= 4.5 ? "se lee en cualquier parte" : "hace falta 4.5"}</span></div></section>
      <section>
        <Range label="Desenfoque" value={g.blur} min={0} max={80} unit=" px" onChange={(blur) => set({ blur })} />
        <Range label="Tinte" value={g.tint} min={0} max={0.95} step={0.01} onChange={(tint) => set({ tint })} />
        <Range label="Saturación" value={g.sat} min={0.5} max={2.5} step={0.05} onChange={(sat) => set({ sat })} />
        <p>El desenfoque mezcla los colores y los deja grises. Subir la saturación a 1.5 o más los trae de vuelta: ese es el secreto del vidrio de macOS.</p>
        <Range label="Grano" value={g.noise} min={0} max={0.6} step={0.02} onChange={(noise) => set({ noise })} />
        <Range label="Luz del borde" value={g.edge} min={0} max={1} step={0.05} onChange={(edge) => set({ edge })} />
        <Range label="Curvatura" value={g.bend} min={0} max={160} onChange={(bend) => set({ bend })} />
        {g.bend > 0 && <Range label="Ancho del bisel" value={g.rim} min={8} max={90} unit=" px" onChange={(rim) => set({ rim })} />}
        <p>La curvatura solo existe en Chromium. Crew es Electron, así que se puede usar.</p>
        <label className="t-check"><input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} />Vidrio oscuro</label>
      </section>
      <section><h3 className="l-h3">Imagen</h3><Pictures value={src} onChange={setSrc} /></section>
      <section><pre className="l-code">{css}</pre><div><Copy text={css} label="Copiar CSS" /></div></section>
    </Bench>
  );
}
