import { ChevronDown, Clock, Library, PanelLeft, Plus, Server, Settings, SquarePen } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { ProviderMark, type Provider } from "../../scene/data";
import { Face, IconButton, Menu, Quota, State, type Status } from "../../scene/kit";

export interface S { id: string; title: string; bot?: string; provider: Provider; when: string; status: Status }
export const BOT_NAMES = ["Iris", "Otto", "Nora", "Milo"];
export const FIRST: S[] = [
  { id: "menu", title: "Winter menu page", bot: "Iris", provider: "claude", when: "now", status: "needs" },
  { id: "suppliers", title: "Reply to suppliers", bot: "Otto", provider: "codex", when: "2m", status: "working" },
  { id: "invoices", title: "December invoices", bot: "Nora", provider: "claude", when: "40m", status: "unread" },
  { id: "booking", title: "Booking form error", bot: "Milo", provider: "grok", when: "3h", status: "failed" },
  { id: "window", title: "Photos for the window", bot: "Iris", provider: "claude", when: "Mon", status: "idle" },
  { id: "hours", title: "Opening hours, holidays", provider: "codex", when: "Sat", status: "idle" },
];
/** The list every sidebar on the page reads, so that one change can be judged in all of them at once. */
export const Sessions = createContext<{ list: S[]; held: (n: number) => void }>({ list: FIRST, held: () => {} });
export const useSessions = () => useContext(Sessions);

const LOUD: Status[] = ["needs", "failed", "working", "unread", "idle"];
export const loudest = (ss: S[]): Status => LOUD.find((l) => ss.some((s) => s.status === l)) ?? "idle";
export const ofBot = (list: S[], bot: string | undefined) => list.filter((s) => s.bot === bot);

export function SideShell({ children, fresh }: { children: ReactNode; fresh?: boolean | undefined }) {
  return (
    <aside className="cw-side">
      <header className="cw-side-head">
        <Menu width={200} trigger={<button type="button" className="cw-ws"><span className="cw-mark">CN</span><b>Café Norte</b><ChevronDown /></button>} items={[{ label: "Café Norte", checked: true, icon: <span className="cw-mark">CN</span> }, { label: "House", icon: <span className="cw-mark">H</span> }, "-", { label: "New workspace", icon: Plus }]} />
        <IconButton icon={PanelLeft} label="Hide sidebar" />
      </header>
      <nav className="cw-nav">
        <button type="button" className="cw-row" aria-current={fresh || undefined}><SquarePen /><span>New session</span></button>
        <button type="button" className="cw-row"><Clock /><span>Routines</span></button>
        <button type="button" className="cw-row"><Server /><span>Services</span></button>
        <button type="button" className="cw-row"><Library /><span>Library</span></button>
      </nav>
      <div className="cw-scroll">{children}</div>
      <footer className="cw-side-foot">
        <span className="cw-quotas"><Quota left={0.62} label="Claude" /><Quota left={0.88} label="Codex" /><Quota left={0.09} label="Grok" /></span>
        <IconButton icon={Settings} label="Settings" />
      </footer>
    </aside>
  );
}

export function Row({ s, on, pick, face, flip }: { s: S; on: boolean; pick: () => void; face?: boolean; flip?: boolean }) {
  return (
    <button type="button" className="cw-row" data-session data-status={s.status} data-flip={flip ? s.id : undefined} aria-current={on || undefined} onClick={pick}>
      {face && s.bot ? <span className="ix-lead"><Face bot={s.bot} size={18} busy={s.status === "working"} /></span> : <span className="ix-lead"><ProviderMark of={s.provider} /></span>}
      <span>{s.title}</span>
      <time>{s.when}</time>
      <State of={s.status} />
    </button>
  );
}

/** As today: first who, then what. A row never leaves its place; only its dot changes. */
export function ByKind({ fresh, at }: { fresh?: boolean; at?: string }) {
  const { list } = useSessions();
  const [on, setOn] = useState(at === undefined ? "menu" : list.find((s) => s.title === at)?.id);
  return (
    <SideShell fresh={fresh}>
      <div className="cw-label"><span>Bots</span><IconButton icon={Plus} label="New bot" /></div>
      <div className="cw-bots" style={{ gridTemplateColumns: "repeat(4, 1fr)", gap: 2 }}>
        {BOT_NAMES.map((b) => {
          const own = ofBot(list, b);
          return <button key={b} type="button" className="cw-bot" onClick={() => own[0] && setOn(own[0].id)}><Face bot={b} size={30} busy={loudest(own) === "working"} /><span>{b}</span><State of={loudest(own)} /></button>;
        })}
      </div>
      <div className="cw-label"><span>Sessions</span></div>
      <div className="cw-sessions">{list.map((s) => <Row key={s.id} s={s} on={!fresh && s.id === on} pick={() => setOn(s.id)} />)}</div>
    </SideShell>
  );
}
