import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { useLabTheme } from "../../../store";
import { Range, Seg } from "../../../ui/ui";
import { Bar, Half, Pair, Piece, useMechanism, within, type Bench } from "../bench";
import homer from "../../../../art/homer.jpg";
import sweets from "../../../../art/sweets.jpg";
import winter from "../../../../art/winter.jpg";

const ART = { homer, sweets, winter };
type Art = keyof typeof ART;
type RGB = [number, number, number];
const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const light = ([r, g, b]: RGB) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const ratio = (a: RGB, b: RGB) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Ink of the text and colour of the veil, by theme. */
const SKIN: Record<"light" | "dark", { ink: RGB; veil: RGB }> = { light: { ink: [77, 77, 77], veil: [255, 255, 255] }, dark: { ink: [189, 189, 191], veil: [22, 22, 23] } };
const BLOCK = 4;

function Side({ good, at, move, veil, blur, art, mech }: { good: boolean; at: { x: number; y: number }; move: (p: { x: number; y: number }) => void; veil: number; blur: number; art: Art; mech: boolean }) {
  const theme = useLabTheme();
  const skin = SKIN[theme];
  const room = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  const grab = useRef<{ x: number; y: number } | null>(null);
  const [photo, setPhoto] = useState<{ ctx: CanvasRenderingContext2D; w: number; h: number } | null>(null);
  const [worst, setWorst] = useState<{ n: number; x: number; y: number } | null>(null);
  const [size, setSize] = useState(0);

  // The same painting, cropped and blurred as the browser shows it, where its pixels can be read.
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize(Math.round(e!.contentRect.width)));
    ro.observe(room.current!);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!size) return;
    let mine = true;
    const img = new Image();
    img.onload = () => {
      if (!mine) return;
      const w = room.current!.clientWidth, h = room.current!.clientHeight;
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      const k = Math.max(w / img.width, h / img.height);
      if (blur) ctx.filter = `blur(${blur}px)`;
      // The blur would fade the borders of the canvas into nothing: a little more painting than fits.
      ctx.drawImage(img, (w - img.width * k) / 2, (h - img.height * k) / 2, img.width * k, img.height * k);
      setPhoto({ ctx, w, h });
    };
    img.src = ART[art];
    return () => { mine = false; };
  }, [art, blur, size]);

  // The worst spot behind the words, in blocks about as big as the stroke of a letter.
  useLayoutEffect(() => {
    if (!photo) return;
    const lines = document.createRange();
    lines.selectNodeContents(words.current!);
    let low = { n: 99, x: 0, y: 0 };
    for (const b of lines.getClientRects()) {
      const o0 = within(room.current!, b.left, b.top);
      const x0 = Math.max(0, Math.round(o0.x)), y0 = Math.max(0, Math.round(o0.y));
      const w = Math.min(photo.w - x0, Math.round(b.width)), h = Math.min(photo.h - y0, Math.round(b.height));
      if (w < BLOCK || h < BLOCK) continue;
      const d = photo.ctx.getImageData(x0, y0, w, h).data;
      for (let y = 0; y + BLOCK <= h; y += BLOCK) for (let x = 0; x + BLOCK <= w; x += BLOCK) {
        const sum: RGB = [0, 0, 0];
        for (let j = 0; j < BLOCK; j++) for (let i = 0; i < BLOCK; i++) { const o = ((y + j) * w + x + i) * 4; sum[0] += d[o]!; sum[1] += d[o + 1]!; sum[2] += d[o + 2]!; }
        const behind = sum.map((v, i) => (v / BLOCK ** 2) * (1 - veil / 100) + skin.veil[i]! * (veil / 100)) as RGB;
        const n = ratio(skin.ink, behind);
        if (n < low.n) low = { n, x: x0 + x + BLOCK / 2, y: y0 + y + BLOCK / 2 };
      }
    }
    setWorst(low);
  }, [photo, at, veil, skin]);

  const place = (e: PointerEvent) => {
    if (!grab.current) return;
    const p = within(room.current!, e.clientX, e.clientY);
    const r = room.current!, c = card.current!;
    move({ x: Math.min(1, Math.max(0, (p.x - grab.current.x) / (r.clientWidth - c.offsetWidth))), y: Math.min(1, Math.max(0, (p.y - grab.current.y) / (r.clientHeight - c.offsetHeight))) });
  };
  const n = worst?.n ?? 0;
  const pass = n >= 4.5;
  return (
    <Half label={good ? `Velo al ${veil} %, desenfoque de ${blur} px` : "Vidrio como en las capturas: velo al 20 %"} good={good} bad={!!worst && !pass} height={290}
      foot={<div className="d-meter" data-pass={pass || undefined}><i style={{ width: `${Math.min(100, ((n - 1) / 11) * 100)}%` }} /><b style={{ left: `${(3.5 / 11) * 100}%` }}><span>4,5</span></b></div>}
      out={worst ? <><strong>{n.toFixed(1).replace(".", ",")} a 1</strong> en el peor punto. {pass ? "Se lee" : n >= 3 ? "No alcanza para texto normal" : "No se lee"}</> : "Midiendo"}>
      <Piece>
        <div ref={room} className="d-art" style={{ backgroundImage: `url(${ART[art]})` }}>
          <div ref={card} className="d-glass" tabIndex={0} role="group" aria-label="Aviso que se puede mover con las flechas" style={{ left: `calc((100% - 300px) * ${at.x})`, top: `calc((100% - 92px) * ${at.y})`, backdropFilter: `blur(${blur}px)`, background: `rgb(${skin.veil.join(" ")} / ${veil / 100})` }}
            onPointerDown={(e) => { const p = within(e.currentTarget, e.clientX, e.clientY); grab.current = p; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={place} onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}
            onKeyDown={(e) => { const d = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[e.key]; if (!d) return; e.preventDefault(); move({ x: Math.min(1, Math.max(0, at.x + d[0]!)), y: Math.min(1, Math.max(0, at.y + d[1]!)) }); }}>
            <b>Iris finished the winter menu</b>
            <p ref={words} style={{ color: `rgb(${skin.ink.join(" ")})` }}>14 prices and 3 photos changed. Open it before it goes live tomorrow at nine.</p>
          </div>
          {mech && worst && <span className="d-spot" style={{ left: worst.x, top: worst.y }} />}
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  const [mech, toggle] = useMechanism(true);
  const theme = useLabTheme();
  const [at, setAt] = useState({ x: 0.5, y: 0.75 });
  const [veil, setVeil] = useState(82);
  const [blur, setBlur] = useState(20);
  const [art, setArt] = useState<Art>("homer");
  return (
    <>
      <Bar text={`Arrastra el aviso por el cuadro hasta la parte más ${theme === "light" ? "oscura" : "clara"}. Después baja el velo hasta que falle.`}>
        <Seg label="Cuadro" value={art} options={[{ id: "homer", label: "Mar" }, { id: "sweets", label: "Dulces" }, { id: "winter", label: "Nieve" }]} onChange={setArt} />
        <div className="d-knobs"><Range label="Velo" value={veil} min={0} max={100} unit=" %" onChange={setVeil} /><Range label="Desenfoque" value={blur} min={0} max={40} unit=" px" onChange={setBlur} /></div>
        {toggle}
      </Bar>
      <Pair><Side good={false} at={at} move={setAt} veil={20} blur={8} art={art} mech={mech} /><Side good at={at} move={setAt} veil={veil} blur={blur} art={art} mech={mech} /></Pair>
    </>
  );
}

export const contraste: Bench = {
  id: "contraste",
  group: "Forma",
  name: "Contraste",
  title: "Texto sobre un cuadro, medido en vivo",
  why: "En una captura el vidrio se ve bien porque alguien eligió qué había detrás. En uso, detrás pasa cualquier cosa, y basta un trozo del mismo tono que la letra para que una palabra desaparezca. El desenfoque quita las formas pero no cambia la luz: lo que salva el texto es el velo. Por eso se mide el peor punto y no el promedio.",
  number: ["4,5 a 1", "para texto normal, 3 a 1 para texto grande y para lo que distingue un control. El círculo marca el punto donde se midió."],
  proof: [
    { kind: "Guía de plataforma", says: "El límite de contraste.", links: [["WCAG 1.4.3", "https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html"]] },
    { kind: "Oficio", says: "Medir sobre el peor fondo posible y dar una versión opaca.", links: [["NN/g", "https://www.nngroup.com/articles/glassmorphism/"]] },
  ],
  crew: ["Solo en parte", "Vidrio en menús, avisos o la barra, con el velo que pase la prueba en el peor punto. Donde se lee de verdad, el chat y los archivos, fondo sólido."],
  Demo,
};
