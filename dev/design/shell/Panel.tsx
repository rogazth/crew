import { type KeyboardEvent, useEffect, useReducer, useRef } from "react";
import { sources, tools } from "./content";
import { icons } from "./icons";
import { ToolMenu } from "./menus";
import { closeEdge, useShell } from "./store";
import { Tip } from "./Tip";

interface Tabs {
  /** Ids. For now every tab is the same page; give each one its kind here. */
  open: number[];
  active: number;
  next: number;
}
type Action = { type: "add" } | { type: "select"; id: number } | { type: "close"; id: number };

function reduce(tabs: Tabs, action: Action): Tabs {
  if (action.type === "add") return { open: [...tabs.open, tabs.next], active: tabs.next, next: tabs.next + 1 };
  if (action.type === "select") return { ...tabs, active: action.id };
  const at = tabs.open.indexOf(action.id);
  const open = tabs.open.filter((id) => id !== action.id);
  return { ...tabs, open, active: action.id === tabs.active ? (open[Math.min(at, open.length - 1)] ?? 0) : tabs.active };
}

export function Panel() {
  const shown = useShell((s) => (s.narrow ? s.drawer === "panel" : s.panel === "open"));
  const [tabs, dispatch] = useReducer(reduce, { open: [1], active: 1, next: 2 });

  // The panel closes with its last tab, and opens again with a new one.
  const empty = tabs.open.length === 0;
  useEffect(() => {
    if (shown && empty) dispatch({ type: "add" });
  }, [shown, empty]);
  const close = (id: number) => {
    if (tabs.open.length === 1) closeEdge("panel");
    dispatch({ type: "close", id });
  };

  return (
    <aside className="panel" aria-label="Workspace">
      <header className="panel-head">
        <div className="tabs">
          <TabList tabs={tabs} onSelect={(id) => dispatch({ type: "select", id })} onClose={close} />
          <Tip label="New tab">
            <button type="button" className="tab-new" aria-label="New tab" onClick={() => dispatch({ type: "add" })}>
              <icons.plus size={14} />
            </button>
          </Tip>
        </div>
        <Tip label="Close workspace">
          <button type="button" className="icon-button" data-closes aria-label="Close workspace" onClick={() => closeEdge("panel")}>
            <icons.panel />
          </button>
        </Tip>
      </header>
      <div className="panel-body" role="tabpanel" aria-label="New tab">
        {!empty && <NewTabPage key={tabs.active} onOpenTab={() => dispatch({ type: "add" })} />}
      </div>
    </aside>
  );
}

interface TabListProps {
  tabs: Tabs;
  onSelect: (id: number) => void;
  onClose: (id: number) => void;
}

function TabList({ tabs, onSelect, onClose }: TabListProps) {
  const list = useRef<HTMLDivElement>(null);
  const count = useRef(tabs.open.length);

  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tabs.active]);

  // Closing a tab with the keyboard leaves the focus on the next one.
  useEffect(() => {
    if (tabs.open.length < count.current && document.activeElement === document.body) list.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
    count.current = tabs.open.length;
  }, [tabs.open.length]);

  const onKeyDown = (e: KeyboardEvent, id: number) => {
    if (e.key === "Delete") return onClose(id);
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const at = tabs.open.indexOf(id);
    const to = (at + step + tabs.open.length) % tabs.open.length;
    onSelect(tabs.open[to]!);
    list.current?.querySelectorAll<HTMLElement>("[role=tab]")[to]?.focus();
  };

  return (
    <div ref={list} className="tab-list" role="tablist" aria-label="Workspace">
      {tabs.open.map((id) => {
        const selected = id === tabs.active;
        return (
          <span
            key={id}
            className="tab"
            data-selected={selected || undefined}
            role="presentation"
            // Without this the middle button starts the browser's autoscroll.
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => e.button === 1 && onClose(id)}
          >
            <button type="button" className="tab-button" role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1} onClick={() => onSelect(id)} onKeyDown={(e) => onKeyDown(e, id)}>
              <icons.globe size={14} />
              <span className="tab-name">New tab</span>
            </button>
            <button type="button" className="tab-close" aria-label="Close New tab" tabIndex={-1} onClick={() => onClose(id)}>
              <icons.close size={10} stroke={2.2} />
            </button>
          </span>
        );
      })}
    </div>
  );
}

function NewTabPage({ onOpenTab }: { onOpenTab: () => void }) {
  return (
    <>
      <label className="address">
        <icons.search size={14} />
        <input aria-label="Search or enter URL" placeholder="Search or enter URL" spellCheck={false} />
      </label>

      <section className="panel-section">
        <h3>Tools</h3>
        <ul className="list">
          {tools.map((tool) => (
            <li key={tool.label} className="tool">
              <button type="button" className="tool-open">
                <span className="tile">
                  <tool.icon size={15} />
                </span>
                <span className="row-title">{tool.label}</span>
                <kbd>{tool.keys}</kbd>
              </button>
              <ToolMenu keys={tool.keys} onOpenTab={onOpenTab}>
                <button type="button" className="tool-more" aria-label={`More for ${tool.label}`}>
                  <icons.more size={15} />
                </button>
              </ToolMenu>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel-section">
        <h3>Suggested</h3>
        <ul className="list">
          {sources.map((source) => (
            <li key={source.site}>
              <button type="button" className="source">
                <span className="tile">{source.mark}</span>
                <span className="source-text">
                  <span className="row-title truncate">{source.title}</span>
                  <span className="source-site truncate">{source.site}</span>
                </span>
                <span className="source-go">
                  <icons.arrowOut size={14} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
