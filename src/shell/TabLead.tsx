import { FileIcon } from "../kit/FileIcon";
import { Icon } from "../kit/Icon";
import { SiteIcon } from "../kit/SiteIcon";
import { Spinner } from "../kit/Signal";
import { useDriver } from "../state/browserHolds";
import { useIcon } from "../state/browserIcons";
import { useLive, usePages } from "../state/browserPages";
import { useTerminalTabs } from "../state/terminalTabs";
import type { Tab } from "../state/tabs";
import { useUnsaid } from "../state/unsaid";
import { PLACE } from "./places";
import { SessionMark } from "./SessionMark";

/** What leads a tab: who a chat is with, a site's icon, or what it is. */
export function TabLead({ tab }: { tab: Tab }) {
  if (tab.kind === "session") return <SessionLead id={tab.sessionId} />;
  if (tab.kind === "browser") return <PageLead id={tab.pageId} />;
  if (tab.kind === "terminal") return <TerminalLead id={tab.terminalId} />;
  if (tab.kind === "history") return <Icon name="history" size={15} />;
  if (tab.kind === "search") return <Icon name="search" size={15} />;
  if (tab.kind === "files") return <Icon name="folder" size={15} />;
  if (tab.kind === "file") return <FileIcon name={tab.path} />;
  if (tab.kind === "place") return <Icon name={PLACE[tab.place].icon} size={15} />;
  return <Icon name="new-tab" size={15} />;
}

/** It is a new tab until something is said in it: with the first letter its tab looks as it did. */
function SessionLead({ id }: { id: string }) {
  const unsaid = useUnsaid((state) => id in state);
  return unsaid ? <Icon name="new-tab" size={15} /> : <SessionMark id={id} size={18} />;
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
  if (driver) return <SessionMark id={driver} size={18} />;
  return loading ? <Spinner /> : <SiteIcon icon={failed ? null : icon} none={secret ? "private" : "web"} />;
}

function TerminalLead({ id }: { id: string }) {
  return useTerminalTabs((state) => state.working[id]) ? <Spinner /> : <Icon name="command" size={15} />;
}
