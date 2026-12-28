import { ContextMenu } from "@base-ui/react/context-menu";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { dropZone } from "../../kit/drop";
import { FindBar } from "../../kit/FindBar";
import { useCarry } from "../../state/carry";
import { sideOf, useTabs, type TabSide } from "../../state/tabs";
import { keptOf, keyOf } from "../../state/terminals";
import { useTerminalTabs } from "../../state/terminalTabs";
import { useSaid } from "./said";
import { TerminalMenu } from "./TerminalMenu";
import { viewOf, type TerminalView } from "./view";
import { Words } from "./Words";
import "./terminal.css";

export type TerminalPageProps = { workspaceId: string; terminalId: string };

/** A terminal, on either side. Its screen lives in its view, which this page shows while the tab is open. */
export default function TerminalPage({ workspaceId, terminalId: id }: TerminalPageProps) {
  const [view] = useState(() => viewOf(workspaceId, id));
  const side = useTabs((state) => (state.strips[workspaceId] && sideOf(state.strips[workspaceId], keyOf(id))) ?? "middle");
  const title = useTerminalTabs((state) => state.titles[id]);
  const slot = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const hide = view.show(slot.current!);
    if (comesWithTheKeys(id, slot.current!, side)) view.term.focus();
    return hide;
    // Going to the other side makes another page.
  }, [id, view, side]);

  useEffect(
    () =>
      dropZone(page.current!, {
        takes: (load) => {
          const { things } = useCarry.getState();
          const no = load.is === "own" ? view.cantTake(things) : null;
          const art = load.is === "own" ? { files: things.map(({ name }) => name) } : undefined;
          if (no) return { as: "all", refuses: no, art: "folder" };
          return { as: "all", says: (load.is === "own" ? things.length : load.count) > 1 ? "Drop to type their paths" : "Drop to type its path", ...(art && { art }) };
        },
        drop: (load, _, brought) => void view.bring(load.is === "own" ? useCarry.getState().things : [...brought!.files, ...brought!.folders], brought?.folders),
      }),
    [view],
  );
  return (
    <div
      ref={page}
      className="relative min-h-0 flex-1 overflow-hidden"
      data-terminal={id}
    >
      <ContextMenu.Root>
        <ContextMenu.Trigger ref={slot} role="group" aria-label={title ? `Terminal, ${title}` : "Terminal"} aria-keyshortcuts="Control+F6" className="absolute inset-0 font-mono" />
        <TerminalMenu view={view} />
      </ContextMenu.Root>
      <Find id={id} view={view} />
      <Link id={id} />
      <Words id={id} view={view} workspaceId={workspaceId} side={side} />
    </div>
  );
}

/** Whether the person came to this tab, and so to type in it. It also shows by itself, and the arrows of the strip only pass by it. */
function comesWithTheKeys(id: string, slot: HTMLElement, side: TabSide): boolean {
  const at = document.activeElement;
  if (useTabs.getState().side !== side) return false;
  // One that starts now was asked for, wherever the keys were.
  if (!keptOf(id)?.up) return true;
  if (!at || at === document.body) return true;
  return Boolean(slot.closest("[role=tabpanel]")?.parentElement?.contains(at)) && !at.matches("[role=tab]:focus-visible");
}

function Find({ id, view }: { id: string; view: TerminalView }) {
  const find = useSaid(id, (said) => said.find);
  if (!find) return null;
  return (
    <FindBar
      label="Find in terminal"
      query={find.query}
      found={find.found}
      asked={find.asked}
      onQuery={(query) => view.lookFor(query)}
      onStep={(by) => view.stepMatch(by)}
      onClose={() => view.stopFinding()}
    />
  );
}

/** Where the link under the pointer goes. */
function Link({ id }: { id: string }) {
  const link = useSaid(id, (said) => said.link);
  if (!link) return null;
  return <span className="pointer-events-none absolute bottom-2 left-2 z-10 max-w-[calc(100%-1rem)] truncate rounded-r2 bg-pop px-2 py-1 text-small text-t2 shadow-float">{link}</span>;
}
