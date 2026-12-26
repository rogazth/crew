import { Icon } from "../kit/Icon";
import { SiteIcon } from "../kit/SiteIcon";
import { Spinner } from "../kit/Signal";
import { pictureType } from "../lib/pictures";
import { useDriver } from "../state/browserHolds";
import { useIcon } from "../state/browserIcons";
import { useLive, usePages } from "../state/browserPages";
import { SeedFace } from "../state/BotFace";
import { useNewBots } from "../state/newBots";
import { useTerminalTabs } from "../state/terminalTabs";
import type { Tab } from "../state/tabs";
import { PLACE } from "./places";
import { SessionMark } from "./SessionMark";

/** What leads a tab: who a chat is with, a site's icon, or what it is. */
export function TabLead({ workspaceId, tab, open }: { workspaceId: string; tab: Tab; open: boolean }) {
  if (tab.kind === "session") return <SessionMark id={tab.sessionId} size={18} vivid={open} />;
  if (tab.kind === "profile") return <SessionMark id={tab.sessionId} size={18} vivid={open} />;
  if (tab.kind === "browser") return <PageLead id={tab.pageId} />;
  if (tab.kind === "terminal") return <TerminalLead id={tab.terminalId} />;
  if (tab.kind === "new-bot") return <DraftLead workspaceId={workspaceId} />;
  if (tab.kind === "history") return <Icon name="history" size={15} />;
  if (tab.kind === "search") return <Icon name="search" size={15} />;
  if (tab.kind === "files") return <Icon name="folder" size={15} />;
  if (tab.kind === "file") return <Icon name={pictureType(tab.path) ? "image" : "file"} size={15} />;
  return <Icon name={tab.kind === "place" ? PLACE[tab.place].icon : "new-tab"} size={15} />;
}

/** The face it will have: its chat has the same one here. */
function DraftLead({ workspaceId }: { workspaceId: string }) {
  const face = useNewBots((state) => state[workspaceId]?.face);
  return face === undefined ? null : <SeedFace seed={face} size={18} />;
}

/** Whoever is using it, while an agent does. A private page keeps its mark: it is in the same strip as the others. */
function PageLead({ id }: { id: string }) {
  const loading = useLive((state) => state[id]?.loading);
  const secret = usePages((state) => state[id]?.private);
  const url = usePages((state) => state[id]?.url);
  const icon = useIcon(usePages((state) => (state[id]?.private ? undefined : state[id]?.icons)), url);
  // What is there then is not the site's.
  const failed = useLive((state) => Boolean(state[id]?.error));
  const driver = useDriver(id);
  if (driver) return <SessionMark id={driver} size={18} vivid />;
  return loading ? <Spinner /> : <SiteIcon icon={failed ? null : icon} none={secret ? "private" : "web"} />;
}

function TerminalLead({ id }: { id: string }) {
  return useTerminalTabs((state) => state.working[id]) ? <Spinner /> : <Icon name="command" size={15} />;
}
