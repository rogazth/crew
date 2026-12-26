import { Suspense } from "react";
import { NewTab } from "../features/newTab/NewTab";
import { aheadPage, useAhead } from "../kit/ahead";
import { Empty } from "../kit/Empty";
import { Boundary, FailedPlace } from "../kit/Failed";
import { Icon } from "../kit/Icon";
import { loadsFiles } from "../state/fileTabs";
import { activeTab, stripOf, useTabs, type Place, type Tab, type TabSide } from "../state/tabs";
import "./fileKeys";
import { leftOpen } from "./leftOpen";
import { PLACE } from "./places";
import { SessionMark } from "./SessionMark";

const CHAT = aheadPage(() => import("../features/chat/ChatPage").then(({ ChatPage }) => ({ default: ChatPage })));
const LIBRARY = aheadPage(() => import("../features/library/Library"));
const ROUTINES = aheadPage(() => import("../features/routines/Routines"));
const SERVICES = aheadPage(() => import("../features/services/Services"));
const FILES = aheadPage(() => import("../features/files/Files"));
const SEARCH = aheadPage(() => import("../features/search/Search"));
const FILE = aheadPage(() => import("../features/files/FilePage"));
const BROWSER = aheadPage(() => import("../features/browser/BrowserPage"));
const HISTORY = aheadPage(() => import("../features/browser/HistoryPage"));
const NEW_BOT = aheadPage(() => import("../features/newBot/NewBot"));
const PROFILE = aheadPage(() => import("../features/bot/BotProfile"));
const TERMINAL = aheadPage(() => import("../features/terminal/TerminalPage"));

/** The code of a tab's page, for those that are not in the first load. */
function codeOf(tab: Tab) {
  if (tab.kind === "session") return CHAT;
  if (tab.kind === "profile") return PROFILE;
  if (tab.kind === "browser") return BROWSER;
  if (tab.kind === "history") return HISTORY;
  if (tab.kind === "files") return FILES;
  if (tab.kind === "search") return SEARCH;
  if (tab.kind === "file") return FILE;
  if (tab.kind === "terminal") return TERMINAL;
  if (tab.kind === "new-bot") return NEW_BOT;
  if (tab.kind === "place") return { routines: ROUTINES, services: SERVICES, library: LIBRARY }[tab.place];
  return null;
}

// What the window opens on comes while crewd is asked for the workspaces, not once they are drawn.
for (const tab of leftOpen()) codeOf(tab)?.get().catch(() => {});

/** The page of a side's open tab, the same on either side. Each surface takes its place here as it is built. */
export function TabPage({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const tab = useTabs((state) => activeTab(stripOf(state, workspaceId, side)));
  // A new session, or bot, has the keys at once, wherever it is asked for from.
  useAhead(CHAT);
  useAhead(NEW_BOT);
  return (
    <Boundary what={`page:${tab.kind}`} of={`${workspaceId} ${tab.key}`} fallback={(retry) => <FailedPlace title="Could not show this page" onRetry={retry} />}>
      <Page workspaceId={workspaceId} side={side} tab={tab} />
    </Boundary>
  );
}

function Page({ workspaceId, side, tab }: { workspaceId: string; side: TabSide; tab: Tab }) {
  if (tab.kind === "session") return <CHAT.Part workspaceId={workspaceId} sessionId={tab.sessionId} />;
  if (tab.kind === "profile") return <PROFILE.Part workspaceId={workspaceId} sessionId={tab.sessionId} side={side} />;
  if (tab.kind === "browser") return <BROWSER.Part key={tab.key} workspaceId={workspaceId} pageId={tab.pageId} />;
  if (tab.kind === "history") return <HISTORY.Part key={workspaceId} workspaceId={workspaceId} side={side} />;
  if (tab.kind === "files")
    return (
      <Suspense>
        <FileSoon />
        <FILES.Part key={workspaceId} workspaceId={workspaceId} side={side} />
      </Suspense>
    );
  if (tab.kind === "search")
    return (
      <Suspense>
        <FileSoon />
        <SEARCH.Part key={workspaceId} workspaceId={workspaceId} side={side} Mark={SessionMark} />
      </Suspense>
    );
  if (tab.kind === "file") return <FILE.Part key={tab.key} workspaceId={workspaceId} side={side} file={{ envId: tab.envId, path: tab.path }} />;
  if (tab.kind === "new-bot") return <NEW_BOT.Part workspaceId={workspaceId} />;
  if (tab.kind === "terminal") return <TERMINAL.Part key={tab.key} workspaceId={workspaceId} terminalId={tab.terminalId} />;
  if (tab.kind === "place") return <PlacePage key={`${workspaceId} ${tab.place}`} place={tab.place} workspaceId={workspaceId} side={side} />;
  if (side === "right") return <NewTab key={workspaceId} workspaceId={workspaceId} places={PLACE} Mark={SessionMark} />;
  return <Empty lead={<Icon name="new-tab" size={20} />} title="New tab" />;
}

loadsFiles(() => void FILE.get().catch(() => {}));
function FileSoon() {
  useAhead(FILE);
  return null;
}

function PlacePage({ place, ...where }: { place: Place; workspaceId: string; side: TabSide }) {
  const Part = { library: LIBRARY, routines: ROUTINES, services: SERVICES }[place].Part;
  return <Part {...where} />;
}
