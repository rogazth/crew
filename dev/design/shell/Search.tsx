import { Dialog } from "@base-ui/react/dialog";
import { Fragment, type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Command, commands } from "./content";
import { icons } from "./icons";
import { AppMark } from "./marks";
import { setCurrent, toggleTheme, useDark } from "./store";

const MOD = /mac/i.test(navigator.platform) ? "⌘" : "Ctrl";
const MAX_HEIGHT = 360;

const handle = Dialog.createHandle();
export const openSearch = () => handle.open(null);

/** The command palette. ⌘K or Ctrl+K opens and closes it from anywhere. */
export function Search() {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      if (handle.isOpen) handle.close();
      else openSearch();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Dialog.Root handle={handle}>
      <Dialog.Portal>
        <Dialog.Backdrop className="palette-scrim" />
        <Dialog.Popup className="palette" aria-label="Search">
          <Palette />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

interface Row {
  command: Command;
  keys?: string[];
  /** Set on the row that asks the assistant about what was typed. */
  ask?: boolean;
}
interface Section {
  title?: string;
  rows: Row[];
}

function find(query: string, dark: boolean): Section[] {
  const q = query.trim().toLowerCase();
  const matches = (c: Command) => [c.label, c.hint, c.words].some((text) => text?.toLowerCase().includes(q));
  const sections: Section[] = q ? [{ rows: [{ command: { label: query.trim(), app: "assistant" }, ask: true }] }] : [];
  for (const group of commands) {
    const items = group.items
      .map((c) => (c.run === "theme" ? { ...c, label: `Switch to ${dark ? "light" : "dark"} mode`, icon: dark ? icons.sun : icons.moon } : c))
      .filter((c) => !q || matches(c));
    if (items.length) sections.push({ title: group.title, rows: items.map((command, i) => ({ command, keys: group.numbered ? [MOD, String(i + 1)] : command.keys })) });
  }
  return sections;
}

function Palette() {
  const dark = useDark();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [lit, setLit] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);

  const sections = useMemo(() => find(query, dark), [query, dark]);
  const rows = sections.flatMap((s) => s.rows);
  /** The index of the first row of each section. */
  const starts = sections.map((_, i) => sections.slice(0, i).reduce((sum, s) => sum + s.rows.length, 0));

  const run = (row: Row | undefined) => {
    if (!row) return;
    if (row.command.run === "go") setCurrent(row.command.label);
    if (row.command.run === "theme") toggleTheme();
    handle.close();
  };
  const go = (index: number) => {
    setActive(index);
    setLit(true);
    const row = inner.current?.querySelectorAll<HTMLElement>(".palette-row")[index];
    if (index === 0) list.current?.scrollTo({ top: 0 });
    else row?.scrollIntoView({ block: "nearest" });
  };

  // The list takes the height of what it shows, and the pill the place of the active row.
  useLayoutEffect(() => {
    if (list.current && inner.current) list.current.style.height = `${Math.min(MAX_HEIGHT, inner.current.offsetHeight)}px`;
  }, [sections]);
  useLayoutEffect(() => {
    const row = inner.current?.querySelectorAll<HTMLElement>(".palette-row")[active];
    if (row) pill.current?.style.setProperty("transform", `translateY(${row.offsetTop}px)`);
  }, [active, sections]);

  const onKeyDown = (e: KeyboardEvent) => {
    const count = rows.length;
    const section = starts.filter((start) => start <= active).length - 1;
    if (e.key === "ArrowDown") go((active + 1) % count);
    else if (e.key === "ArrowUp") go((active - 1 + count) % count);
    else if (e.key === "Tab") go(starts[(section + (e.shiftKey ? -1 : 1) + starts.length) % starts.length]!);
    else if (e.key === "Enter") run(rows[active]);
    else if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) {
      const row = rows.find((r) => r.keys?.[0] === MOD && r.keys[1] === e.key);
      if (!row) return;
      run(row);
    } else if (e.key === "Escape" && query) {
      // The first Escape empties the field; the second one closes.
      setQuery("");
      setActive(0);
      e.stopPropagation();
    } else return;
    e.preventDefault();
  };

  return (
    <div onKeyDown={onKeyDown}>
      <label className="palette-field">
        <icons.find stroke={1.65} />
        <input
          autoFocus
          value={query}
          placeholder="Type a command or search…"
          aria-label="Type a command or search"
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={`palette-${active}`}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setLit(true);
            list.current?.scrollTo({ top: 0 });
          }}
        />
        <kbd className="key">
          <icons.enter size={12} stroke={2.2} />
        </kbd>
      </label>

      <div ref={list} className="palette-list" onMouseLeave={() => setLit(false)}>
        <div ref={inner} id="palette-list" className="palette-inner" role="listbox" aria-label="Commands">
          <span ref={pill} className="palette-pill" data-lit={lit || undefined} aria-hidden />
          {sections.map((section, s) => (
            <div key={section.title ?? "ask"} role="group" aria-label={section.title ?? "Assistant"} className="palette-section">
              {section.title && <h3>{section.title}</h3>}
              {section.rows.map((row, r) => {
                const index = starts[s]! + r;
                return (
                  <button
                    key={row.ask ? "ask" : row.command.label}
                    id={`palette-${index}`}
                    type="button"
                    className="palette-row"
                    role="option"
                    aria-selected={index === active}
                    tabIndex={-1}
                    // Not on enter: rows that scroll under a still pointer must not take the highlight.
                    onMouseMove={() => {
                      setActive(index);
                      setLit(true);
                    }}
                    onClick={() => run(row)}
                  >
                    <RowIcon command={row.command} />
                    <span className="palette-text truncate">
                      {row.ask ? <>Ask assistant about “<mark>{row.command.label}</mark>”</> : <Marked text={row.command.label} query={query} />}
                      {row.command.hint && <span><Marked text={row.command.hint} query={query} /></span>}
                    </span>
                    {row.keys && <Keys of={row.keys} />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <footer className="palette-foot">
        <span>
          <kbd className="key">Tab</kbd> to jump between sections
        </span>
        <span>
          <Keys of={[MOD, "K"]} /> to open
        </span>
      </footer>
    </div>
  );
}

function RowIcon({ command }: { command: Command }) {
  if (command.app) return <span className="palette-app"><AppMark of={command.app} /></span>;
  const Glyph = command.icon ?? icons.file;
  return <span className="palette-icon"><Glyph size={16} stroke={command.run === "go" ? undefined : 1.65} /></span>;
}

function Keys({ of }: { of: string[] }) {
  return (
    <span className="keys">
      {of.map((key) => <kbd key={key} className="key">{key}</kbd>)}
    </span>
  );
}

function Marked({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return <Fragment>{text}</Fragment>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}
