import { ArrowRight, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Button, Face, State, Working } from "../../scene/kit";
import type { SlotProps } from "../../types";

/** One column per digit: when a number changes, only its digit moves. */
function Digits({ text }: { text: string }) {
  return (
    <span className="mos-digits" role="timer" aria-label={text}>
      {[...text].map((c, i) => (/\d/.test(c) ? <span key={text.length - i} className="mos-digit" aria-hidden style={{ "--d": +c } as CSSProperties}><i>{"0123456789".split("").map((n) => <b key={n}>{n}</b>)}</i></span> : <span key={text.length - i} aria-hidden>{c}</span>))}
    </span>
  );
}

const LEFT = [["Claude", 62], ["Codex", 88], ["Grok", 9]] as const;

/** The first screen's tiles: what waits for you, what is working, what failed and what is left. Each one opens the real thing. */
export function Bento({ view, live }: SlotProps) {
  const box = useRef<HTMLDivElement>(null);
  const [sec, setSec] = useState(132);
  const on = view === "start";
  useEffect(() => {
    if (!on || !live) return;
    const t = setInterval(() => setSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [on, live]);
  if (!on) return null;
  const open = (i: number) => box.current?.closest(".cw-window")?.querySelectorAll<HTMLElement>("[data-session]")[i]?.click();
  return (
    <div className="mos-bento" ref={box}>
      <section className="mos-tile" data-tile="needs">
        <header><Face bot="Iris" size={34} /><State of="needs" /></header>
        <h2>Iris wants to publish cafenorte.com</h2>
        <footer><span>1 page, 14 photos</span><Button kind="primary" onClick={() => open(0)}>Review<ArrowRight /></Button></footer>
      </section>
      <button type="button" className="mos-tile" data-tile="working" onClick={() => open(1)}>
        <header><Working size={30} /><Digits text={`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`} /></header>
        <h2>Reply to suppliers</h2>
      </button>
      <section className="mos-tile" data-tile="left">
        <h2>Left this week</h2>
        <ul>{LEFT.map(([name, n]) => <li key={name} data-low={n < 15 || undefined}><span>{name}</span><i style={{ "--v": `${n}%` } as CSSProperties} /><b>{n}%</b></li>)}</ul>
      </section>
      <section className="mos-tile" data-tile="failed">
        <header><h2>Booking form error</h2><State of="failed" /></header>
        <Button onClick={() => open(3)}><RotateCcw />Try again</Button>
      </section>
    </div>
  );
}
