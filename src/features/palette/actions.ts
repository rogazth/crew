import { envOfSession } from "../../lib/client/registry";
import type { IconName } from "../../kit/Icon";
import { openBrowser } from "../../state/browserPages";
import { COLOR_MODES, setColorMode, useColorMode } from "../../state/colorMode";
import { LAYOUTS, setLayout, togglePanel, toggleSidebar, useFrame } from "../../state/frame";
import { askFind, chatInUse } from "../../state/chatFind";
import { matches, NARROW, TIGHT } from "../../state/media";
import { newBot } from "../../state/newBots";
import { newSession } from "../../state/newSessions";
import { stopChat } from "../../state/paletteChat";
import { answering } from "../../state/paletteReach";
import { openProfile } from "../../state/profiles";
import { useSessions } from "../../state/sessions";
import { NEW } from "../../state/subviews";
import { activeTab, canReopen, openTerminal, reopenTab, stripOf, useTabs } from "../../state/tabs";
import { isHidden } from "../../state/unsaid";
import { useWorkspaces } from "../../state/workspaces";
import { goToThing } from "./go";
import type { Does, Item, Window } from "./item";

/** What can be made or done now from anywhere, what is made first. What would do nothing is not in it. */
export function actionsNow({ onNewWorkspace }: Window): Item[] {
  const { activeId } = useWorkspaces.getState();
  return [
    ...(activeId ? made(activeId) : []),
    action("new-workspace", "workspace", "New workspace", { go: onNewWorkspace }, "create add"),
    ...(activeId ? done(activeId) : []),
  ];
}

const action = (id: string, icon: IconName, name: string, does: Does, also?: string): Item => ({ key: `action:${id}`, lead: { icon }, name, does, ...(also && { also }) });

function made(id: string): Item[] {
  return [
    action("new-session", "new-session", "New session", { go: (side) => newSession(id, side) }, "create add start chat agent"),
    action("new-bot", "bot", "New bot", { go: (side) => newBot(id, side) }, "create add agent assistant helper"),
    action("new-browser", "web", "New browser tab", { go: (side) => void openBrowser(id, { side }) }, "create add open web page site internet"),
    action("new-terminal", "command", "New terminal", { go: (side) => void openTerminal(id, side) }, "create add open shell console command line"),
    // A bot runs it.
    ...(useSessions.getState().lists[id]?.bots.length ? [action("new-routine", "routines", "New routine", { go: (side) => goToThing(id, "routines", NEW, side) }, "create add schedule")] : []),
    action("new-service", "services", "New service", { go: (side) => goToThing(id, "services", NEW, side) }, "create add server process"),
  ];
}

function done(id: string): Item[] {
  const tabs = useTabs.getState();
  const tab = activeTab(stripOf(tabs, id));
  const chat = tab.kind === "session" ? useSessions.getState().rows[tab.sessionId] : undefined;
  // Its machine has to be there to be told.
  const reached = chat && answering().includes(envOfSession(chat.id));
  const talk = chatInUse();
  const busy = reached && ["starting", "working", "needs-input"].includes(chat.status);
  return [
    ...(canReopen(tabs, id) ? [action("reopen", "reopen", "Reopen closed tab", { go: () => reopenTab(id) })] : []),
    ...(chat?.kind === "bot" ? [action("profile", "profile", `Profile of ${chat.name}`, { go: (side) => openProfile(id, chat.id, side) }, "memory library files about")] : []),
    ...(talk ? [action("find", "search", "Find in chat", { go: () => askFind(talk) }, "search look for words messages")] : []),
    ...(reached && !isHidden(chat.id) ? [action("rename", "edit", `Rename ${chat.name}`, { rename: chat.id })] : []),
    ...(busy ? [action("stop", "stop", `Stop ${chat.name}`, { act: () => stopChat(chat.id) })] : []),
  ];
}

/** What changes the window itself. */
export function windowNow(): Item[] {
  const hasPanel = useWorkspaces.getState().activeId !== null;
  const { layout, sidebar, panel, peek, panelOver } = useFrame.getState();
  const { mode } = useColorMode.getState();
  const [narrow, tight] = [matches(NARROW), matches(TIGHT)];
  const sideShows = narrow ? peek === "yes" : sidebar;
  const panelShows = tight ? panelOver : panel;
  return [
    action("sidebar", "sidebar", sideShows ? "Hide the sidebar" : "Show the sidebar", { act: () => toggleSidebar(narrow) }, "left side"),
    ...(hasPanel ? [action("panel", "panel", panelShows ? "Hide the right side" : "Show the right side", { act: () => togglePanel(tight) }, "right panel")] : []),
    ...LAYOUTS.filter(({ id }) => id !== layout).map(({ id, label }) => action(`layout-${id}`, "layout", `Use the ${label} layout`, { act: () => setLayout(id) }, "appearance")),
    // Without Electron there is none to choose.
    ...COLOR_MODES.filter(({ id }) => mode && id !== mode).map(({ id, label }) =>
      action(`theme-${id}`, "theme", `Use the ${label.toLowerCase()} theme`, { act: () => setColorMode(id) }, "appearance color mode"),
    ),
  ];
}
