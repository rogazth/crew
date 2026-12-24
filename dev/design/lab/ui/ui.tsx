import { Ban, Check, Heart, Moon, Shapes, Sun } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { setMark, useMarks, type Verdict } from "../store";
import type { Theme } from "../types";
import "./ui.css";

export function Page({ title, lead, children, wide }: { title: string; lead?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className="l-page" style={wide ? { maxWidth: "none" } : undefined}>
      <header>
        <h1 className="l-h1">{title}</h1>
        {typeof lead === "string" ? <p className="l-lead">{lead}</p> : lead}
      </header>
      {children}
    </div>
  );
}

export function Seg<T extends string>({ label, value, options, onChange, icons }: { label: string; value: T; options: { id: T; label: string; icon?: ReactNode }[]; onChange: (v: T) => void; icons?: boolean }) {
  return (
    <div className="l-seg" role="group" aria-label={label} data-icons={icons || undefined}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} title={icons ? o.label : undefined} aria-label={icons ? o.label : undefined} onClick={() => onChange(o.id)}>
          {o.icon}
          {!icons && o.label}
        </button>
      ))}
    </div>
  );
}

export const ThemeSeg = ({ value, onChange }: { value: Theme; onChange: (t: Theme) => void }) => (
  <Seg label="Tema" icons value={value} onChange={onChange} options={[{ id: "light", label: "Claro", icon: <Sun /> }, { id: "dark", label: "Oscuro", icon: <Moon /> }]} />
);

export function Range({ label, value, min, max, step = 1, unit = "", onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="l-range">
      <span>{label}<output>{+value.toFixed(3)}{unit}</output></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
    </label>
  );
}

const VERDICTS: { id: Verdict; label: string; icon: ReactNode; tone: string }[] = [
  { id: "si", label: "Me gusta", icon: <Heart />, tone: "var(--l-yes)" },
  { id: "partes", label: "Solo partes", icon: <Shapes />, tone: "var(--l-some)" },
  { id: "no", label: "No", icon: <Ban />, tone: "var(--l-no)" },
];
/** Three answers, one click. `full` adds the words and a note. */
export function Mark({ id, title, full }: { id: string; title: string; full?: boolean }) {
  const mark = useMarks()[id];
  return (
    <div className={full ? "l-markbox" : undefined}>
      <div className="l-mark" role="group" aria-label={`Tu opinión de ${title}`}>
        {VERDICTS.map((v) => (
          <button key={v.id} type="button" aria-pressed={mark?.v === v.id} aria-label={v.label} title={full ? undefined : v.label} style={{ "--tone": v.tone } as CSSProperties} onClick={() => setMark(id, { title, v: mark?.v === v.id ? undefined : v.id })}>
            {v.icon}
            {full && v.label}
          </button>
        ))}
      </div>
      {full && <textarea className="l-note" key={id} aria-label="Nota" placeholder="Qué te gusta, qué no, con tus palabras" defaultValue={mark?.note ?? ""} onChange={(e) => setMark(id, { title, note: e.target.value || undefined })} />}
    </div>
  );
}

/** Draws its children at a real window size and shrinks the result to the space there is. Mounts when it is about to be seen. */
export function Scaled({ width = 1280, height = 800, children, as: As = "div", ...rest }: { width?: number; height?: number; children: ReactNode; as?: "div" | "a"; href?: string; "aria-label"?: string }) {
  const box = useRef<HTMLElement>(null);
  const [scale, setScale] = useState(0.4);
  const [seen, setSeen] = useState(false);
  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / width));
    ro.observe(el);
    const io = new IntersectionObserver(([e]) => e!.isIntersecting && setSeen(true), { rootMargin: "400px" });
    io.observe(el);
    return () => (ro.disconnect(), io.disconnect());
  }, [width]);
  return (
    <As ref={box as never} className="l-scaled" style={{ height: height * scale }} {...rest}>
      <div style={{ width, height, transform: `scale(${scale})` }} inert>{seen && children}</div>
    </As>
  );
}

/** Copies text and says so in the same place. */
export function Copy({ text, label = "Copiar" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  return <button type="button" className="l-btn" onClick={() => void navigator.clipboard.writeText(text).then(() => setDone(true))}>{done ? <><Check />Copiado</> : label}</button>;
}
