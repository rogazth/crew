import { Suspense, useEffect, type ComponentType } from "react";
import { LibraryShapes } from "../features/library/LibraryShapes";
import { NewTab } from "../features/newTab/NewTab";
import { ToolRow } from "../features/newTab/ToolRow";
import { aheadPage, useAhead } from "../kit/ahead";
import { Boundary, FailedPlace } from "../kit/Failed";
import { PageSoon } from "../kit/PageSoon";
import * as things from "../kit/ThingsLook.pretend";
import { useMedia } from "../kit/useMedia";
import { PHONE } from "../lib/media";
import { PRETENDS } from "../lib/pretend";
import { useBlanks } from "../state/blanks";
import { pageOf } from "../state/newSessions";
import { toField } from "../state/fieldFocus";
import { loadsFiles } from "../state/fileTabs";
import { subviewOf, useSubviews } from "../state/subviews";
import { activeTab, stripOf, useTabs, type Place, type Tab, type TabSide } from "../state/tabs";
import { takesKeys } from "../state/takesKeys";
import { AsLeft } from "./AsLeft";
import "./fileKeys";
import { leftOpen } from "./leftOpen";
import { PLACE } from "./places";
import { SessionMark } from "./SessionMark";

const CHAT = aheadPage(() => import("../features/chat/ChatPage").then(({ ChatPage }) => ({ default: ChatPage })));
const OVERVIEW = aheadPage(() => import("../features/overview/Overview"));
const LIBRARY = aheadPage(() => import("../features/library/Library"), LibraryShapes);
const ROUTINES = aheadPage(() => import("../features/routines/Routines"), listSoon("Routines", "routines"));
const SERVICES = aheadPage(() => import("../features/services/Services"), listSoon("Services", "services"));
const FILES = aheadPage(() => import("../features/files/Files"), () => <PageSoon title="Files" />);
const SEARCH = aheadPage(() => import("../features/search/Search"), () => <PageSoon title="Search" />);
const FILE = aheadPage(() => import("../features/files/FilePage"));
const BROWSER = aheadPage(() => import("../features/browser/BrowserPage"));
const HISTORY = aheadPage(() => import("../features/browser/HistoryPage"), () => <PageSoon title="History" />);
const TERMINAL = aheadPage(() => import("../features/terminal/TerminalPage"));

/** One that was left open in it has a title of its own. */
function listSoon(title: string, place: Place): ComponentType<{ workspaceId: string; side: TabSide }> {
  return function Soon({ workspaceId }) {
    const inside = useSubviews((state) => subviewOf(state, workspaceId, place).id !== null);
    return !inside && <PageSoon title={title} />;
  };
}

/** What a new tab has under its composer, on each side. */
const underOn = (side: TabSide) =>
  function UnderNew(props: { workspaceId: string; onLeave: () => void }) {
    return <OVERVIEW.Part {...props} Mark={SessionMark} first={<ToolRow workspaceId={props.workspaceId} side={side} />} />;
  };
const UNDER: Record<TabSide, ReturnType<typeof underOn>> = { middle: underOn("middle"), right: underOn("right") };

/** The code of a tab's page, for those that are not in the first load. */
function codeOf(tab: Tab) {
  if (tab.kind === "session" || tab.kind === "new") return CHAT;
  if (tab.kind === "browser") return BROWSER;
  if (tab.kind === "history") return HISTORY;
  if (tab.kind === "files") return FILES;
  if (tab.kind === "search") return SEARCH;
  if (tab.kind === "file") return FILE;
  if (tab.kind === "terminal") return TERMINAL;
  if (tab.kind === "place") return { routines: ROUTINES, services: SERVICES, library: LIBRARY }[tab.place];
  return null;
}

// What the window opens on comes while crewd is asked for the workspaces, not once they are drawn.
for (const tab of leftOpen()) {
  codeOf(tab)?.get().catch(() => {});
  if (tab.kind === "new") OVERVIEW.get().catch(() => {});
}

/** The page of a side's open tab, the same on either side. Each surface takes its place here as it is built. */
export function TabPage({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const tab = useTabs((state) => activeTab(stripOf(state, workspaceId, side)));
  // A new session has the keys at once, wherever it is asked for from.
  useAhead(CHAT);
  useAhead(OVERVIEW);
  useAhead(LIBRARY);
  const phone = useMedia(PHONE);
  return (
    <Boundary what={`page:${tab.kind}`} of={`${workspaceId} ${tab.key}`} fallback={(retry) => <FailedPlace title="Could not show this page" onRetry={retry} />}>
      <Page workspaceId={workspaceId} side={side} tab={tab} />
      {phone && <PlacesSoon />}
    </Boundary>
  );
}

function Page({ workspaceId, side, tab }: { workspaceId: string; side: TabSide; tab: Tab }) {
  const isNew = tab.kind === "new" && side === "middle";
  const blank = useBlanks((state) => state[workspaceId]);
  useEffect(() => {
    if (isNew && blank && takesKeys("middle")) toField(blank);
  }, [isNew, blank]);
  // The same page before and after the first letter, which gives it a tab of its own: nothing of it is drawn anew.
  const chat = tab.kind === "session" ? tab.sessionId : isNew ? blank : undefined;
  return (
    <AsLeft key={chat ? `chat ${pageOf(chat)}` : `${workspaceId} ${tab.key}`} workspaceId={workspaceId} side={side} tab={tab}>
      {chat ? <CHAT.Part workspaceId={workspaceId} sessionId={chat} Under={UNDER[side]} /> : pageIn(workspaceId, side, tab)}
    </AsLeft>
  );
}

function pageIn(workspaceId: string, side: TabSide, tab: Tab) {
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
  if (tab.kind === "terminal") return <TERMINAL.Part key={tab.key} workspaceId={workspaceId} terminalId={tab.terminalId} />;
  if (tab.kind === "place") return <PlacePage key={`${workspaceId} ${tab.place}`} place={tab.place} workspaceId={workspaceId} side={side} />;
  return (
    side === "right" && (
      <>
        <NewTab key={workspaceId} workspaceId={workspaceId} places={PLACE} Mark={SessionMark} />
        {PRETENDS && <things.ThingsLook />}
      </>
    )
  );
}

loadsFiles(() => void FILE.get().catch(() => {}));
function FileSoon() {
  useAhead(FILE);
  return null;
}

/** On a phone's network each would be waited for. */
function PlacesSoon() {
  useAhead(FILES);
  useAhead(ROUTINES);
  useAhead(SERVICES);
  return null;
}

function PlacePage({ place, ...where }: { place: Place; workspaceId: string; side: TabSide }) {
  const Part = { library: LIBRARY, routines: ROUTINES, services: SERVICES }[place].Part;
  return <Part {...where} />;
}
