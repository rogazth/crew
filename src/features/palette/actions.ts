import { envOfSession } from "../../lib/client/registry";
import type { IconName } from "../../kit/Icon";
import type { ThingName } from "../../kit/Thing";
import { openBrowser } from "../../state/browserPages";
import { COLOR_MODES, setColorMode, useColorMode } from "../../state/colorMode";
import { LAYOUTS, setLayout, toggleSidebar, useFrame } from "../../state/frame";
import { askFind, chatInUse } from "../../state/chatFind";
import { matches, NARROW, PHONE, TIGHT } from "../../lib/media";
import { newBot } from "../../state/newBots";
import { canMakeRoutine, newRoutine } from "../../state/newRoutines";
import { goToNewTab } from "../../state/newSessions";
import { stopChat } from "../../state/paletteChat";
import { answering } from "../../state/paletteReach";
import { openProfile } from "../../state/profiles";
import { useSessions } from "../../state/sessions";
import { canMakeWorkspace } from "../../state/machineCan";
import { NEW } from "../../state/subviews";
import { activeTab, canReopen, openTerminal, reopenTab, stripOf, turnRightSide, useTabs } from "../../state/tabs";
import { isHidden } from "../../state/unsaid";
import { useWorkspaces } from "../../state/workspaces";
import { goToThing } from "./go";
import type { Does, Item, Window } from "./item";

// Of all three: what would do nothing is not in them.

/** What can be made now from anywhere. */
export function newNow({ onNewWorkspace }: Window): Item[] {
  const { activeId } = useWorkspaces.getState();
  return [...(activeId ? made(activeId) : []), ...(canMakeWorkspace() ? [make("workspace", "workspace", "Workspace", { go: onNewWorkspace })] : [])];
}

const action = (id: string, icon: IconName, name: string, does: Does, also?: string): Item => ({ key: `action:${id}`, lead: { icon }, name, does, ...(also && { also }) });
/** `name`: what it is called after "New", when that is not its short name. */
const make = (id: string, thing: ThingName, short: string, does: Does, also = "", name = short.toLowerCase()): Item => ({ key: `action:new-${id}`, lead: { thing }, name: `New ${name}`, short, does, also: `create add ${also}` });

function made(id: string): Item[] {
  return [
    // What one is for is a chat, which is what its picture says.
    make("tab", "chats", matches(PHONE) ? "Session" : "Tab", { go: (side) => goToNewTab(id, side) }, "new start session chat agent"),
    make("bot", "bot", "Bot", { go: () => newBot(id) }, "agent assistant helper"),
    ...(matches(PHONE)
      ? []
      : [
          make("browser", "browser", "Browser", { go: (side) => void openBrowser(id, { side }) }, "open web page site internet", "browser tab"),
          make("terminal", "terminal", "Terminal", { go: (side) => void openTerminal(id, side) }, "open shell console command line"),
        ]),
    ...(canMakeRoutine(id) ? [make("routine", "routines", "Routine", { go: () => newRoutine(id) }, "schedule repeat every day")] : []),
    make("service", "services", "Service", { go: (side) => goToThing(id, "services", NEW, side) }, "server process"),
  ];
}

/** What is done to the chat that is open. */
export function chatNow(): Item[] {
  const { activeId: id } = useWorkspaces.getState();
  // At its list a phone has nothing open.
  if (!id || (matches(PHONE) && useFrame.getState().peek === "yes")) return [];
  const tab = activeTab(stripOf(useTabs.getState(), id));
  const chat = tab.kind === "session" ? useSessions.getState().rows[tab.sessionId] : undefined;
  // Its machine has to be there to be told.
  const reached = chat && answering().includes(envOfSession(chat.id));
  const talk = chatInUse();
  const busy = reached && ["starting", "working", "needs-input"].includes(chat.status);
  return [
    ...(chat?.kind === "bot" ? [action("profile", "profile", `Profile of ${chat.name}`, { go: () => openProfile(id, chat.id) }, "memory library files about")] : []),
    ...(talk ? [action("find", "search", "Find in chat", { go: () => askFind(talk) }, "search look for words messages")] : []),
    ...(reached && !isHidden(chat.id) ? [action("rename", "edit", `Rename ${chat.name}`, { rename: chat.id })] : []),
    ...(busy ? [action("stop", "stop", `Stop ${chat.name}`, { act: () => stopChat(chat.id) })] : []),
  ];
}

/** What changes the window itself, and what is open in it. */
export function windowNow(): Item[] {
  const { mode } = useColorMode.getState();
  const { activeId } = useWorkspaces.getState();
  return [
    ...(activeId && canReopen(useTabs.getState(), activeId) && !matches(PHONE) ? [action("reopen", "reopen", "Reopen closed tab", { go: () => reopenTab(activeId) })] : []),
    ...(matches(PHONE) ? [] : sidesNow()),
    // Without Electron there is none to choose.
    ...COLOR_MODES.filter(({ id }) => mode && id !== mode).map(({ id, label }) =>
      action(`theme-${id}`, "theme", `Use the ${label.toLowerCase()} theme`, { act: () => setColorMode(id) }, "appearance color mode"),
    ),
  ];
}

/** Its sides, and how they lie. On a phone each is a screen of its own. */
function sidesNow(): Item[] {
  const hasPanel = useWorkspaces.getState().activeId !== null;
  const { layout, sidebar, panel, peek, panelOver } = useFrame.getState();
  const [narrow, tight] = [matches(NARROW), matches(TIGHT)];
  const sideShows = narrow ? peek === "yes" : sidebar;
  const panelShows = tight ? panelOver : panel;
  return [
    action("sidebar", "sidebar", sideShows ? "Hide the sidebar" : "Show the sidebar", { act: () => toggleSidebar(narrow) }, "left side"),
    ...(hasPanel ? [action("panel", "panel", panelShows ? "Hide the right side" : "Show the right side", { act: turnRightSide }, "right panel")] : []),
    ...LAYOUTS.filter(({ id }) => id !== layout).map(({ id, label }) => action(`layout-${id}`, "layout", `Use the ${label} layout`, { act: () => setLayout(id) }, "appearance")),
  ];
}
