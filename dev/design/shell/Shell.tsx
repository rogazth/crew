import { Tooltip } from "@base-ui/react/tooltip";
import { type CSSProperties, memo, type RefObject, useEffect, useRef } from "react";
import { Center } from "./Center";
import { icons } from "./icons";
import { Panel } from "./Panel";
import { Resizer } from "./Resizer";
import { Search } from "./Search";
import { Sidebar } from "./Sidebar";
import { closeDrawer, type Edge, openEdge, useShell } from "./store";

/** The frame re-renders on every step of a drag; what is inside only when its own state changes. */
const Side = memo(Sidebar);
const Main = memo(Center);
const Workspace = memo(Panel);

/** The frame. It says the state in data attributes; tokens.css and layout.css do the rest. */
export function Shell() {
  const { layout, side, panel, sideWidth, panelWidth, narrow, drawer } = useShell((s) => s);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) closeDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);

  const shell = useRef<HTMLDivElement>(null);
  useFocusHandoff(shell, "side", narrow ? drawer === "side" : true);
  useFocusHandoff(shell, "panel", narrow ? drawer === "panel" : panel === "open");

  return (
    <Tooltip.Provider delay={700} closeDelay={0}>
      <div
        ref={shell}
        className="shell"
        data-layout={layout}
        data-side={narrow ? "open" : side}
        data-panel={narrow ? "closed" : panel}
        data-narrow={narrow || undefined}
        data-drawer={drawer ?? undefined}
        style={{ "--side-w": `${sideWidth}px`, "--panel-w": `${panelWidth}px` } as CSSProperties}
      >
        <Side />
        <Main />
        <Workspace />
        <Resizer edge="side" />
        <Resizer edge="panel" />
        <Opener edge="side" />
        <Opener edge="panel" />
        <div className="scrim" onClick={closeDrawer} />
      </div>
      <Search />
    </Tooltip.Provider>
  );
}

/** The button that was pressed goes away with the side: the focus passes to the one that undoes it. */
function useFocusHandoff(shell: RefObject<HTMLDivElement | null>, edge: Edge, shown: boolean) {
  const before = useRef(shown);
  useEffect(() => {
    if (before.current === shown) return;
    before.current = shown;
    const lost = document.activeElement?.closest(`.${edge}, .opener`) ?? document.activeElement === document.body;
    if (lost) shell.current?.querySelector<HTMLElement>(shown ? `.${edge} [data-closes]` : `.opener[data-edge=${edge}]`)?.focus({ preventScroll: true });
  }, [shell, edge, shown]);
}

function Opener({ edge }: { edge: Edge }) {
  const Glyph = edge === "side" ? icons.sidebar : icons.panel;
  return (
    <button type="button" className="icon-button opener" data-edge={edge} aria-label={edge === "side" ? "Open sidebar" : "Open workspace"} onClick={() => openEdge(edge)}>
      <Glyph />
    </button>
  );
}
