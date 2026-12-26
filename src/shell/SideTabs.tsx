import { Signal } from "../kit/Signal";
import { useLive } from "../state/browserPages";
import { useSessions } from "../state/sessions";
import { useFileEdits } from "../state/fileEdits";
import { closeTab, keepTab, openNewTab, selectTab, stripOf, useTabs, type Tab, type TabSide } from "../state/tabs";
import { dragTab } from "./tabDrag";
import { TabLead } from "./TabLead";
import { TabMenu } from "./TabMenu";
import { useTabNames } from "./tabNames";
import { TabStrip } from "./TabStrip";

/** A side's strip: the workspace's tabs in it. */
export function SideTabs({ workspaceId, side, label }: { workspaceId: string; side: TabSide; label: string }) {
  const strip = useTabs((state) => stripOf(state, workspaceId, side));
  const names = useTabNames(strip.tabs);
  return (
    <TabStrip
      label={label}
      tabs={strip.tabs.map((tab, at) => {
        const open = tab.key === strip.active;
        return { key: tab.key, name: names[at]!, lead: <TabLead workspaceId={workspaceId} tab={tab} open={open} />, end: endOf(tab, open), onKeep: tab.kind === "file" && tab.passing ? () => keepTab(tab.key) : null };
      })}
      active={strip.active}
      closable={strip.tabs.length > 1 || strip.tabs[0]!.kind !== "new"}
      onSelect={(key) => selectTab(workspaceId, side, key)}
      onClose={(key) => closeTab(workspaceId, side, key)}
      onHold={(press, key) => {
        if (key !== "new") dragTab(press, workspaceId, key);
      }}
      menu={(on) => <TabMenu workspaceId={workspaceId} side={side} on={on} />}
      onNew={strip.active === "new" ? null : () => openNewTab(workspaceId, side)}
    />
  );
}

function endOf(tab: Tab, open: boolean) {
  if (tab.kind === "file") return <FileEnd id={tab.key.slice("file:".length)} />;
  if (tab.kind === "session") return <TabEnd id={tab.sessionId} open={open} />;
  return tab.kind === "browser" && !open ? <PageEnd id={tab.pageId} /> : null;
}

/** Something is written in it and not saved. */
function FileEnd({ id }: { id: string }) {
  return useFileEdits((state) => state.unsaved[id]) && <span role="img" aria-label="Not saved" className="size-[7px] rounded-full bg-t3" />;
}

/** A page that waits on an answer, while it is not the one open. */
function PageEnd({ id }: { id: string }) {
  return useLive((state) => (state[id]?.prompts.length ?? 0) > 0) && <Signal light="asks" />;
}

/** The chat's light, while it says something the open tab does not: a bot at work shows it in its face. */
function TabEnd({ id, open }: { id: string; open: boolean }) {
  const light = useSessions((state) => state.lights[id]);
  const bot = useSessions((state) => state.rows[id]?.kind === "bot");
  if (!light || light === "unread" || (light === "working" ? bot : open)) return null;
  return <Signal light={light} />;
}
