import {
  Archive, ArrowLeft, ArrowUp, AtSign, Bell, Blocks, Bot, ChevronDown, ChevronRight, CircleHelp, Clock, FileSpreadsheet, Folder, Globe, Image, Keyboard, Library, Monitor, PanelLeft, PanelRight,
  Paperclip, Plus, Server, Settings, Shield, SlidersHorizontal, SquarePen, X, Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { Direction, Layout, Slots, SlotProps, Theme, View } from "../types";
import { MODELS, PRICES, ProviderMark, SESSIONS } from "./data";
import { Area, Button, Face, Field, IconButton, Menu, Quota, Scope, Segmented, Select, Slider, State, Switch, Working, cx, useScope, type MenuEntry } from "./kit";
import "./structure.css";
import "./neutral.css";

interface Props {
  direction?: Direction | undefined;
  theme: Theme;
  view: View;
  layout?: Layout | undefined;
  variants?: Record<string, string> | undefined;
  /** Shaders and loops run only where someone is looking at one. */
  live?: boolean;
  onView?: ((v: View) => void) | undefined;
}

const NO_SLOTS: Slots = {};
export const variantsOf = (d: Direction | undefined, chosen: Record<string, string> = {}) =>
  Object.fromEntries((d?.variants ?? []).map((v) => [v.key, chosen[v.key] ?? v.initial ?? v.options[0]!.id]));

/** The root every direction's CSS hangs from: also used around a lone component. */
export function Dressed({ direction, theme, variants, className, children, style, ...data }: { direction?: Direction | undefined; theme: Theme; variants?: Record<string, string> | undefined; className?: string; children: ReactNode; style?: CSSProperties; [data: `data-${string}`]: string | undefined }) {
  const root = useRef<HTMLDivElement>(null);
  const slots = direction?.slots ?? NO_SLOTS;
  const scope = useMemo(() => ({ root, slots }), [slots]);
  const v = variantsOf(direction, variants);
  return (
    <Scope.Provider value={scope}>
      <BaseTooltip.Provider delay={500} closeDelay={60}>
        <div ref={root} className={cx("cw", className)} data-dir={direction?.id ?? "neutral"} data-theme={theme} style={style} {...Object.fromEntries(Object.entries(v).map(([k, x]) => [`data-v-${k}`, x]))} {...data}>
          {slots.Defs && <slots.Defs />}
          {children}
        </div>
      </BaseTooltip.Provider>
    </Scope.Provider>
  );
}

/** Crew in one window: the same markup for every direction. */
export function Crew({ direction, theme, view, layout, variants, live = false, onView }: Props) {
  const [side, setSide] = useState(true);
  const [panel, setPanel] = useState(true);
  const slots = direction?.slots ?? NO_SLOTS;
  const slot: SlotProps = { theme, view, variants: variantsOf(direction, variants), live, layout: layout ?? direction?.layout ?? "inset" };
  const go = onView ?? (() => {});
  const main = view === "dialog" ? "chat" : view;
  return (
    <Dressed direction={direction} theme={theme} variants={variants} className="cw-window" data-layout={layout ?? direction?.layout ?? "inset"} data-view={view} data-side={side ? "open" : "closed"} data-panel={panel && main === "chat" ? "open" : "closed"}>
      <div className="cw-backdrop">{slots.Backdrop && <slots.Backdrop {...slot} />}</div>
      {main === "settings" ? <SettingsSide back={() => go("start")} /> : <Side view={main} go={go} collapse={() => setSide(false)} />}
      <main className="cw-main">
        <div className="cw-canvas">{slots.Canvas && <slots.Canvas {...slot} />}</div>
        {main !== "settings" && (
          <header className="cw-tabs">
            {!side && <IconButton icon={PanelLeft} label="Show sidebar" onClick={() => setSide(true)} />}
            {main === "chat" ? (
              <>
                <span className="cw-tab" data-on><ProviderMark of="claude" /><b>Winter menu page</b><button type="button" aria-label="Close tab"><X /></button></span>
                <span className="cw-tab"><FileSpreadsheet /><b>winter-menu.xlsx</b><button type="button" aria-label="Close tab"><X /></button></span>
              </>
            ) : (
              <span className="cw-tab" data-on><SquarePen /><b>New session</b><button type="button" aria-label="Close tab"><X /></button></span>
            )}
            <IconButton icon={Plus} label="New tab" onClick={() => go("start")} />
            <span className="cw-grow" />
            {main === "chat" && !panel && <IconButton icon={PanelRight} label="Show panel" onClick={() => setPanel(true)} />}
          </header>
        )}
        {main === "start" && <Start go={go} />}
        {main === "chat" && <Chat />}
        {main === "settings" && <SettingsPage />}
      </main>
      {main === "chat" && <Panel close={() => setPanel(false)} />}
      {view === "dialog" && <NewBot close={() => go("chat")} />}
    </Dressed>
  );
}

const WORKSPACE_MENU: MenuEntry[] = [
  { label: "Café Norte", checked: true, icon: <span className="cw-mark">CN</span> },
  { label: "House", icon: <span className="cw-mark">H</span> },
  { label: "Studio", icon: <span className="cw-mark">S</span> },
  "-",
  { label: "New workspace", icon: Plus },
];

function Side({ view, go, collapse }: { view: View; go: (v: View) => void; collapse: () => void }) {
  return (
    <aside className="cw-side">
      <header className="cw-side-head">
        <Menu trigger={<button type="button" className="cw-ws"><span className="cw-mark">CN</span><b>Café Norte</b><ChevronDown /></button>} items={WORKSPACE_MENU} width={200} />
        <IconButton icon={PanelLeft} label="Hide sidebar" onClick={collapse} />
      </header>
      <nav className="cw-nav">
        <button type="button" className="cw-row" data-new aria-current={view === "start" || undefined} onClick={() => go("start")}><SquarePen /><span>New session</span></button>
        <button type="button" className="cw-row"><Clock /><span>Routines</span></button>
        <button type="button" className="cw-row"><Server /><span>Services</span></button>
        <button type="button" className="cw-row"><Library /><span>Library</span></button>
      </nav>
      <div className="cw-scroll">
        <div className="cw-label"><span>Bots</span><IconButton icon={Plus} label="New bot" onClick={() => go("dialog")} /></div>
        <div className="cw-bots">
          <button type="button" className="cw-bot"><Face bot="Iris" size={30} busy /><span>Iris</span><State of="working" /></button>
          <button type="button" className="cw-bot"><Face bot="Otto" size={30} /><span>Otto</span></button>
          <button type="button" className="cw-bot"><Face bot="Nora" size={30} /><span>Nora</span><State of="unread" /></button>
        </div>
        <div className="cw-label"><span>Sessions</span></div>
        <div className="cw-sessions">
          {SESSIONS.map((s, i) => (
            <div key={s.title} className="cw-row" role="button" tabIndex={0} data-session aria-current={(i === 0 && view === "chat") || undefined} data-status={s.status} onClick={() => go("chat")}>
              <ProviderMark of={s.provider} />
              <span>{s.title}</span>
              <time>{s.when}</time>
              <State of={s.status} />
            </div>
          ))}
        </div>
      </div>
      <footer className="cw-side-foot">
        <span className="cw-quotas">
          <Quota left={0.62} label="Claude" />
          <Quota left={0.88} label="Codex" />
          <Quota left={0.09} label="Grok" />
        </span>
        <IconButton icon={Settings} label="Settings" onClick={() => go("settings")} />
      </footer>
    </aside>
  );
}

function Start({ go }: { go: (v: View) => void }) {
  return (
    <div className="cw-start">
      <h1>What are we working on?</h1>
      <Composer onSend={() => go("chat")} placeholder="Ask anything…" />
      <div className="cw-ways">
        <button type="button" className="cw-way" onClick={() => go("dialog")}><Bot /><span>Make a bot</span></button>
        <button type="button" className="cw-way"><Globe /><span>Open a browser tab</span></button>
        <button type="button" className="cw-way"><Folder /><span>Add a folder</span></button>
      </div>
    </div>
  );
}

function Chat() {
  const [asked, setAsked] = useState<"open" | "Allowed" | "Denied">("open");
  const [said, setSaid] = useState<string[]>([]);
  const [steps, setSteps] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => void log.current?.scrollTo({ top: 1e6 }), [said, asked, steps]);
  return (
    <div className="cw-chat">
      <div className="cw-log" ref={log}>
        <div className="cw-column">
          <div className="cw-me">Get the winter menu ready to publish. Use the new photos and check every price against the spreadsheet.</div>
          <div className="cw-steps" data-open={steps || undefined} style={{ "--secs": 252 } as CSSProperties}>
            <button type="button" onClick={() => setSteps(!steps)} aria-expanded={steps}><span>Worked for 4m 12s</span><ChevronRight /></button>
            <div className="cw-steps-body"><ul>
              <li><FileSpreadsheet /><span>Read winter-menu.xlsx</span></li>
              <li><Image /><span>Placed 14 photos</span></li>
              <li><Globe /><span>Checked the page on a phone</span></li>
            </ul></div>
          </div>
          <div className="cw-text">
            <p>The page is ready. 30 of the 32 prices already matched. These two were out of date on the site, so I used the spreadsheet:</p>
            <table>
              <tbody>{PRICES.map((p) => (<tr key={p.item}><th scope="row">{p.item}</th><td><s>{p.was}</s></td><td>{p.now}</td></tr>))}</tbody>
            </table>
            <p>Otto is adding the new supplier costs, so the margins may move a little this afternoon.</p>
          </div>
          <div className="cw-file"><span className="cw-file-icon"><FileSpreadsheet /></span><span><b>winter-menu.xlsx</b><small>Saved 2 minutes ago</small></span><Button small>Open</Button></div>
          {asked === "open" ? (
            <div className="cw-ask" role="group" aria-label="Permission">
              <div className="cw-ask-head"><Face bot="Iris" size={22} /><b>Iris wants to publish cafenorte.com</b></div>
              <dl><div><dt>Changes</dt><dd>1 page, 14 photos</dd></div><div><dt>Visible to</dt><dd>Everyone</dd></div></dl>
              <div className="cw-ask-foot">
                <Button kind="quiet" onClick={() => setAsked("Denied")}>Deny</Button>
                <span className="cw-grow" />
                <Button onClick={() => setAsked("Allowed")}>Always allow</Button>
                <Button kind="primary" onClick={() => setAsked("Allowed")}>Allow</Button>
              </div>
            </div>
          ) : (
            <div className="cw-settled"><Shield /><span>{asked === "Allowed" ? "You allowed publishing cafenorte.com" : "You said no to publishing cafenorte.com"}</span></div>
          )}
          {said.map((t, i) => <div key={i} className="cw-me">{t}</div>)}
          {(asked === "Allowed" || said.length > 0) && <div className="cw-now"><Working size={16} /><span>{asked === "Allowed" ? "Publishing" : "Reading"}</span></div>}
        </div>
      </div>
      <div className="cw-dock"><Composer onSend={(t) => setSaid((s) => [...s, t])} placeholder={asked === "open" ? "Answer Iris above, or write here" : "Message Iris…"} /></div>
    </div>
  );
}

const ATTACH: MenuEntry[] = [{ label: "Files and images", icon: Paperclip }, { label: "Mention", icon: AtSign }, { label: "Use a skill", icon: Zap }];
export function Composer({ onSend, placeholder, still }: { onSend?: (t: string) => void; placeholder: string; still?: string }) {
  const [text, setText] = useState(still ?? "");
  const send = () => {
    if (!text.trim()) return;
    onSend?.(text.trim());
    setText("");
  };
  return (
    <div className="cw-composer" data-full={text.trim() ? "" : undefined}>
      <textarea rows={1} value={text} placeholder={placeholder} aria-label="Message" spellCheck={false} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
      <div className="cw-bar">
        <Menu side="top" trigger={<button type="button" className="k-ibtn" aria-label="Add"><Plus /></button>} items={ATTACH} />
        <Menu side="top" width={210} trigger={<button type="button" className="cw-chip"><ProviderMark of="claude" /><span>Opus 5.6</span></button>} items={MODELS as MenuEntry[]} />
        <Menu side="top" trigger={<button type="button" className="cw-chip" data-effort="3"><span>High</span></button>} items={["Low", "Medium", "High", "Max"].map((l) => ({ label: l, checked: l === "High" }))} />
        <span className="cw-grow" />
        <Menu side="top" align="end" trigger={<button type="button" className="cw-chip"><Shield /><span>Auto</span></button>} items={[{ label: "Auto", icon: Shield, checked: true }, { label: "Full access", icon: Zap }]} />
        <button type="button" className="cw-send" aria-label="Send" onClick={send}><ArrowUp /></button>
      </div>
    </div>
  );
}

function Panel({ close }: { close: () => void }) {
  return (
    <aside className="cw-panel">
      <header className="cw-tabs">
        <span className="cw-tab" data-on><Globe /><b>cafenorte.com</b><button type="button" aria-label="Close tab"><X /></button></span>
        <IconButton icon={Plus} label="New tab" />
        <span className="cw-grow" />
        <IconButton icon={PanelRight} label="Hide panel" onClick={close} />
      </header>
      <div className="cw-panel-body">
        <div className="cw-address"><Globe /><span>cafenorte.com/winter</span></div>
        <SitePreview />
      </div>
    </aside>
  );
}

/** Somebody else's page: it never takes the direction's look. */
export const SitePreview = () => (
  <div className="cw-site">
    <div className="cw-site-photo" />
    <h2>Winter menu</h2>
    <ul>{[["Cardamom bun", "4.20"], ["Mulled apple", "5.00"], ["Almond nougat", "3.40"], ["Rye and butter", "3.90"], ["Dark chocolate", "4.80"]].map(([a, b]) => <li key={a}><span>{a}</span><span>{b}</span></li>)}</ul>
  </div>
);

export function NewBotForm() {
  return (
    <>
      <div className="cw-who"><button type="button" className="cw-who-face" aria-label="Change face"><Face bot="Milo" size={56} /></button><Field label="Name" defaultValue="Milo" /></div>
      <Area label="What it does" rows={3} defaultValue="Answers booking emails, and asks me before promising a table for more than eight." />
      <div className="k-field"><label>Model</label><Select label="Model" options={["Opus 5.6", "GPT-6 Astra", "Grok 4.7"]} icons={[<ProviderMark key="c" of="claude" />, <ProviderMark key="o" of="codex" />, <ProviderMark key="g" of="grok" />]} /></div>
      <div className="k-field"><label>Effort</label><Slider label="Effort" initial={66} step={33} marks={4} /></div>
      <div className="k-field"><label>Permissions</label><Segmented label="Permissions" options={["Auto", "Full access"]} /></div>
    </>
  );
}
function NewBot({ close }: { close: () => void }) {
  useScope();
  return (
    <div className="cw-veil" onMouseDown={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => e.key === "Escape" && close()}>
      <div className="cw-dialog" role="dialog" aria-label="New bot">
        <header><h2>New bot</h2><IconButton icon={X} label="Close" tip={false} onClick={close} /></header>
        <div className="cw-dialog-body"><NewBotForm /></div>
        <footer><Button kind="quiet" onClick={close}>Cancel</Button><Button kind="primary" onClick={close}>Create bot</Button></footer>
      </div>
    </div>
  );
}

const PAGES = [["General", SlidersHorizontal], ["Notifications", Bell], ["Shortcuts", Keyboard], ["Agents", Bot], ["Connectors", Blocks], ["Machines", Monitor], ["Usage", Archive], ["Help", CircleHelp]] as const;
function SettingsSide({ back }: { back: () => void }) {
  return (
    <aside className="cw-side">
      <header className="cw-side-head"><button type="button" className="cw-ws" onClick={back}><ArrowLeft /><b>Settings</b></button></header>
      <nav className="cw-nav">{PAGES.map(([name, Icon], i) => <button key={name} type="button" className="cw-row" aria-current={i === 0 || undefined}><Icon /><span>{name}</span></button>)}</nav>
    </aside>
  );
}
const DAYS = [32, 48, 21, 60, 74, 12, 8, 44, 66, 81, 58, 90, 39, 52];
export const Bars = () => (
  <div className="cw-bars" role="img" aria-label="Hours worked by agents, last 14 days">{DAYS.map((d, i) => <i key={i} style={{ "--h": `${d}%` } as CSSProperties} data-today={i === DAYS.length - 1 || undefined} />)}</div>
);
export const SettingRow = ({ label, children }: { label: string; children: ReactNode }) => <div className="cw-set"><span>{label}</span>{children}</div>;
function SettingsPage() {
  return (
    <div className="cw-settings">
      <div className="cw-column">
        <h1>General</h1>
        <section><h3>Appearance</h3><div className="cw-group">
          <SettingRow label="Theme"><Segmented label="Theme" options={["System", "Light", "Dark"]} /></SettingRow>
          <SettingRow label="Text size"><Slider label="Text size" initial={40} /></SettingRow>
          <SettingRow label="Language"><Select label="Language" options={["English", "Español"]} /></SettingRow>
        </div></section>
        <section><h3>While agents work</h3><div className="cw-group">
          <SettingRow label="Keep this computer awake"><Switch label="Keep awake" defaultChecked /></SettingRow>
          <SettingRow label="Sound when one needs you"><Switch label="Sound" defaultChecked /></SettingRow>
          <SettingRow label="Group finished sessions"><Switch label="Group" /></SettingRow>
        </div></section>
        <section><h3>Last two weeks</h3><div className="cw-group" data-pad><div className="cw-figure"><b>41.5</b><span>hours of work</span></div><Bars /></div></section>
      </div>
    </div>
  );
}
