import { ArrowUp, AtSign, FileSpreadsheet, Paperclip, Plus, Shield, Square, X, Zap } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Dressed, variantsOf } from "../../scene/Crew";
import { ProviderMark, type Provider } from "../../scene/data";
import { IconButton, Menu, cx, type MenuEntry } from "../../scene/kit";
import type { Direction, Theme, View } from "../../types";
import { ByKind } from "./side";

/* ── What a piece of the section is ── */
export interface Alt {
  id: string;
  name: string;
  /** One sentence each. */
  bet: string;
  wins: string;
  loses: string;
  from: { label: string; shot?: string; url?: string }[];
  View: ComponentType;
  /** Takes the whole row. */
  wide?: boolean;
}
export interface Piece {
  id: string;
  name: string;
  /** What is being decided, in plain words. */
  question: string;
  /** Ids of the alternatives I would choose. */
  pick: string[];
  why: string[];
  cell: number;
  height: number;
  /** What all the alternatives share: a clock, a list that changes. Draws its own controls. */
  Frame?: ComponentType<{ children: ReactNode }>;
  alts: Alt[];
}

/** The clothes of every window on the page, and whether this one is alone and big. */
export const Dress = createContext<{ d: Direction | undefined; theme: Theme; full: boolean }>({ d: undefined, theme: "light", full: false });
export const useDress = () => useContext(Dress);

/* ── Windows ── */
interface WinProps { title?: string; mark?: Provider | null; view?: View; side?: ReactNode; only?: boolean; panel?: ReactNode; panelWidth?: number; /** The first screen brings its own content. */ filled?: boolean; className?: string; children?: ReactNode; onKeyDown?: (e: KeyboardEvent) => void }
/** Crew's window on the direction's real surfaces. Alone and big it gets its sidebar; in a cell only what is being judged. */
export function Win({ title = "Winter menu page", mark = "claude", view = "chat", side, only, panel, panelWidth, filled, className, children, onKeyDown }: WinProps) {
  const { d, theme, full } = useDress();
  const slot = { theme, view, variants: variantsOf(d), live: full };
  const Backdrop = d?.slots?.Backdrop;
  // One direction does not paint a picture on the first screen: it lays out a board there, and two contents do not fit.
  const Canvas = filled && d?.id === "mosaico" ? undefined : d?.slots?.Canvas;
  const bar = side ?? (full ? <ByKind fresh={view === "start"} at={title} /> : null);
  const alone = only && !full;
  return (
    <Dressed direction={d} theme={theme} className={cx("cw-window ix-win", alone && "ix-alone", className)} style={panelWidth ? ({ "--panel-w": `${panelWidth}px` } as CSSProperties) : undefined} data-layout={d?.layout ?? "inset"} data-view={view} data-side={bar ? "open" : "closed"} data-panel={panel ? "open" : "closed"} data-filled={filled ? "" : undefined}>
      <div className="cw-backdrop">{Backdrop && <Backdrop {...slot} />}</div>
      {bar}
      {!alone && (
        <main className="cw-main" onKeyDown={onKeyDown}>
          <div className="cw-canvas">{Canvas && <Canvas {...slot} />}</div>
          <header className="cw-tabs">
            <span className="cw-tab" data-on>{mark && <ProviderMark of={mark} />}<b>{title}</b><button type="button" aria-label="Close tab"><X /></button></span>
            <IconButton icon={Plus} label="New tab" />
          </header>
          {children}
        </main>
      )}
      {panel}
    </Dressed>
  );
}

/** A window and, under it, the lab's controls for what depends on time. */
export const Stage = ({ children, strip }: { children: ReactNode; strip?: ReactNode }) => (
  <>
    <div className="i-stage">{children}</div>
    <div className="i-strip">{strip}</div>
  </>
);
export const LabButton = ({ children, on, ...rest }: { children: ReactNode; on?: boolean; disabled?: boolean; onClick: () => void }) => (
  <button type="button" className="l-btn i-btn" aria-pressed={on} {...rest}>{children}</button>
);
/** Runs something in 3 seconds, so there is time to put the pointer where the test needs it. */
export function Later({ children, run }: { children: string; run: () => void }) {
  const [left, setLeft] = useState(0);
  const act = useRef(run);
  act.current = run;
  useEffect(() => {
    if (!left) return;
    const t = setTimeout(() => { setLeft(left - 1); if (left === 1) act.current(); }, 1000);
    return () => clearTimeout(t);
  }, [left]);
  return <LabButton onClick={() => setLeft(3)}>{left ? `${children}: ${left}` : `${children} en 3 s`}</LabButton>;
}

/* ── Motion ── */
export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const EASE = "cubic-bezier(.22, 1, .36, 1)";
/** Remembers where things with `data-flip` were, and slides them from there to where they are now. */
export function useFlip(root: RefObject<HTMLElement | null>, key: unknown, onMoved?: (el: HTMLElement) => void) {
  const was = useRef<Map<string, number> | null>(null);
  const all = () => [...(root.current?.querySelectorAll<HTMLElement>("[data-flip]") ?? [])];
  const mark = useCallback(() => { was.current = new Map(all().map((e) => [e.dataset.flip!, e.getBoundingClientRect().top])); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const before = was.current;
    was.current = null;
    if (!before) return;
    for (const e of all()) {
      e.getAnimations().filter((a) => a.id === "flip").forEach((a) => a.cancel());
      const y = before.get(e.dataset.flip!);
      const dy = y === undefined ? 0 : y - e.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) continue;
      if (!still()) e.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 280, easing: EASE, id: "flip" });
      onMoved?.(e);
    }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return mark;
}
/** Leaves a copy of what goes away, fading in its place, so nothing blinks out. */
export function ghost(el: Element | null | undefined) {
  if (!(el instanceof HTMLElement) || still()) return;
  const box = el.offsetParent as HTMLElement | null;
  if (!box) return;
  const a = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const copy = el.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  Object.assign(copy.style, { position: "absolute", left: `${a.left - b.left}px`, top: `${a.top - b.top}px`, width: `${a.width}px`, height: `${a.height}px`, margin: "0", pointerEvents: "none" });
  // Inside a wrapper with the class of the first screen, so the copy keeps the look it had there.
  const wrap = document.createElement("div");
  wrap.className = "cw-start";
  Object.assign(wrap.style, { position: "absolute", inset: "0", display: "block", padding: "0", pointerEvents: "none" });
  wrap.append(copy);
  box.append(wrap);
  copy.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-6px)" }], { duration: 160, easing: "ease-out", fill: "forwards" }).finished.finally(() => wrap.remove());
}

/* ── Conversation ── */
/** Some directions let the log run under the composer. Then what is read keeps the height of the composer free, whatever it grows to. */
export function useRoom(log: RefObject<HTMLElement | null>, dock: RefObject<HTMLElement | null>) {
  const { d } = useDress();
  useLayoutEffect(() => {
    const l = log.current, k = dock.current;
    if (!l || !k) return;
    let end = true;
    const seen = () => { end = l.scrollHeight - l.scrollTop - l.clientHeight < 40; };
    const fit = () => {
      l.style.paddingBottom = getComputedStyle(k).position === "absolute" ? `${k.offsetHeight + 14}px` : "";
      if (end) l.scrollTop = 1e6;
    };
    fit();
    l.addEventListener("scroll", seen, { passive: true });
    const ro = new ResizeObserver(fit);
    ro.observe(k);
    return () => (ro.disconnect(), l.removeEventListener("scroll", seen));
  }, [d, log, dock]);
}
/** What is read, and below it where one writes. `turn` changes when something is said: then it goes to the end. */
export function Talk({ children, dock, turn, logRef }: { children: ReactNode; dock: ReactNode; turn?: unknown; logRef?: RefObject<HTMLDivElement | null> }) {
  const own = useRef<HTMLDivElement>(null);
  const log = logRef ?? own;
  const foot = useRef<HTMLDivElement>(null);
  useRoom(log, foot);
  const first = useRef(true);
  useEffect(() => { log.current?.scrollTo({ top: 1e6, behavior: first.current || still() ? "instant" : "smooth" }); first.current = false; }, [turn, log]);
  return (
    <div className="cw-chat">
      <div className="cw-log" ref={log}><div className="cw-column">{children}</div></div>
      <div className="cw-dock" ref={foot}>{dock}</div>
    </div>
  );
}
export const Me = ({ children }: { children: ReactNode }) => <div className="cw-me">{children}</div>;
export const Say = ({ children }: { children: ReactNode }) => <div className="cw-text">{children}</div>;
export const MenuAsk = () => <Me>Get the winter menu ready to publish. Use the new photos and check every price against the spreadsheet.</Me>;

/* ── Composer ── */
const ATTACH: MenuEntry[] = [{ label: "Files and images", icon: Paperclip }, { label: "Mention", icon: AtSign }, { label: "Use a skill", icon: Zap }];
const NAMES: [string, Provider][] = [["Opus 5.6", "claude"], ["Sonnet 5.6", "claude"], ["GPT-6 Astra", "codex"], ["Grok 4.7", "grok"]];
export const USUAL = { model: "Opus 5.6", effort: "High", access: "Auto" };
export type Options = typeof USUAL;
export const AddMenu = () => <Menu side="top" trigger={<button type="button" className="k-ibtn" aria-label="Add"><Plus /></button>} items={ATTACH} />;
export function OptionChip({ of, value, set, odd }: { of: keyof Options; value: Options; set: (o: Options) => void; odd?: boolean }) {
  const now = value[of];
  const pick = (v: string) => ({ label: v, checked: v === now, onPick: () => set({ ...value, [of]: v }) });
  const items: MenuEntry[] =
    of === "model" ? NAMES.map(([n, p]) => ({ ...pick(n), icon: <ProviderMark of={p} /> }))
    : of === "effort" ? ["Low", "Medium", "High", "Max"].map(pick)
    : [{ ...pick("Auto"), icon: Shield }, { ...pick("Full access"), icon: Zap }];
  return (
    <Menu side="top" align={of === "access" ? "end" : "start"} items={items} trigger={
      <button type="button" className="cw-chip ix-opt" data-odd={odd || undefined} data-risk={now === "Full access" || undefined}>
        {of === "model" && <ProviderMark of={NAMES.find(([n]) => n === now)![1]} />}
        {of === "access" && (now === "Auto" ? <Shield /> : <Zap />)}
        <span>{now}</span>
      </button>
    } />
  );
}

export interface WellProps {
  value: string;
  onChange: (t: string) => void;
  onSend: () => void;
  placeholder: string;
  /** Inside the composer, over the text: files, a question, a line of what is running. */
  top?: ReactNode;
  /** Only the text and the button: the options live elsewhere. */
  quiet?: boolean;
  /** The model of whoever is being talked to. */
  model?: string;
  options?: Options;
  setOptions?: (o: Options) => void;
  busy?: boolean;
  onStop?: () => void;
  /** There is something to send even without text. */
  ready?: boolean;
  field?: RefObject<HTMLTextAreaElement | null>;
  onKey?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
}
export function Well({ value, onChange, onSend, placeholder, top, quiet, model, options, setOptions, busy, onStop, ready, field, onKey }: WellProps) {
  const [own, setOwn] = useState<Options>(model ? { ...USUAL, model } : USUAL);
  const o = options ?? own;
  const set = setOptions ?? setOwn;
  const full = !!value.trim() || !!ready;
  const send = () => full && onSend();
  const end = (
    <span className="ix-end">
      {busy && <button type="button" className="ix-stop" aria-label="Stop" onClick={onStop}><Square /></button>}
      <button type="button" className="cw-send" aria-label={busy ? "Queue" : "Send"} onClick={send}><ArrowUp /></button>
    </span>
  );
  return (
    <div className={cx("cw-composer ix-well", quiet && "ix-quiet")} data-full={full ? "" : undefined}>
      {top}
      <textarea ref={field} rows={1} value={value} placeholder={placeholder} aria-label="Message" spellCheck={false} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { onKey?.(e); if (!e.defaultPrevented && e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
      {quiet ? end : (
        <div className="cw-bar">
          <AddMenu />
          <OptionChip of="model" value={o} set={set} />
          <OptionChip of="effort" value={o} set={set} />
          <span className="cw-grow" />
          <OptionChip of="access" value={o} set={set} />
          {end}
        </div>
      )}
    </div>
  );
}

/** Opens and closes by height, from where it was born. */
export const Fold = ({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) => (
  <div className={cx("ix-fold", className)} data-open={open || undefined} inert={!open}><div>{children}</div></div>
);
export function FileChip({ name, drop }: { name: string; drop?: (() => void) | undefined }) {
  const pic = /\.jpg$/.test(name);
  return (
    <span className="ix-file" data-pic={pic || undefined}>
      {pic ? <i role="img" aria-label={name} /> : <><FileSpreadsheet /><span>{name}</span></>}
      {drop && <button type="button" aria-label={`Remove ${name}`} onClick={drop}><X /></button>}
    </span>
  );
}
export const clock = (s: number) => (s < 60 ? `${Math.floor(s)}s` : `${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`);
