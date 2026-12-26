import { useEffect, useLayoutEffect, useRef } from "react";
import { Empty } from "../../kit/Empty";
import { Icon } from "../../kit/Icon";
import { Page, PageHead } from "../../kit/Page";
import { SearchField } from "../../kit/Field";
import { Waiting } from "../../kit/Waiting";
import { useUnlistedChat } from "../../state/chatMachine";
import { watchLibrary } from "../../state/library";
import { watchMemory } from "../../state/memory";
import { changeProfile, downOf, goOut, keepDown, profileOf, useProfiles, type View } from "../../state/profiles";
import { watchRoutines } from "../../state/routines";
import { useSessions } from "../../state/sessions";
import { useWayBack } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { FilePage } from "./FilePage";
import { Library, LibraryWhole } from "./Library";
import { AddMemory, Memories, Memory } from "./Memory";
import { RunsWith } from "./RunsWith";
import { Who } from "./Who";
import { Works } from "./Works";

type ProfileProps = { workspaceId: string; sessionId: string; side: TabSide };

/** Who a bot is, what it remembers, what it made, and what it runs with. Its chat is another tab. */
export default function BotProfile(props: ProfileProps) {
  const known = useSessions((state) => state.rows[props.sessionId] !== undefined);
  return known ? <Known key={props.sessionId} {...props} /> : <Unlisted workspaceId={props.workspaceId} />;
}

function Known({ workspaceId, sessionId, side }: ProfileProps) {
  const view = useProfiles((state) => profileOf(state, sessionId).view);
  const name = useSessions((state) => state.rows[sessionId]?.name ?? "");
  useEffect(() => watchMemory(sessionId), [sessionId]);
  useEffect(() => watchLibrary(sessionId), [sessionId]);
  useEffect(() => watchRoutines(workspaceId), [workspaceId]);
  if (view.at === "memory")
    return (
      <Inside sessionId={sessionId} side={side} view={view} title="Memory" name={name} search="Search its memory" add={<AddMemory sessionId={sessionId} />}>
        <Memories sessionId={sessionId} />
      </Inside>
    );
  if (view.at === "library")
    return (
      <Inside sessionId={sessionId} side={side} view={view} title="Library" name={name} search="Search its files">
        <LibraryWhole sessionId={sessionId} />
      </Inside>
    );
  if (view.at === "file") return <FilePage key={view.id} sessionId={sessionId} side={side} id={view.id} />;
  return (
    <Page key="all" label={`${name}, profile`}>
      <Down sessionId={sessionId} view={view} />
      <Who workspaceId={workspaceId} sessionId={sessionId} />
      <Memory sessionId={sessionId} />
      <Library workspaceId={workspaceId} sessionId={sessionId} />
      <Works workspaceId={workspaceId} sessionId={sessionId} />
      <RunsWith sessionId={sessionId} />
    </Page>
  );
}

type InsideProps = { sessionId: string; side: TabSide; view: View; title: string; name: string; search: string; add?: React.ReactNode; children: React.ReactNode };

/** One of its parts, whole, with what finds something in it. */
function Inside({ sessionId, side, view, title, name, search, add, children }: InsideProps) {
  const query = useProfiles((state) => profileOf(state, sessionId).query);
  const back = () => goOut(sessionId);
  useWayBack(side, back);
  return (
    <Page key={view.at} label={`${name}, ${title.toLowerCase()}`} lands>
      <Down sessionId={sessionId} view={view} />
      <PageHead title={title} back={{ name, go: back }}>
        {add}
      </PageHead>
      <SearchField
        aria-label={search}
        placeholder="Search"
        className="mt-5"
        value={query}
        onChange={(event) => changeProfile(sessionId, { query: event.target.value })}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !query) return;
          event.preventDefault();
          changeProfile(sessionId, { query: "" });
        }}
      />
      {children}
    </Page>
  );
}

/** Keeps how far down the page is, and is there again when it is come back to. */
function Down({ sessionId, view }: { sessionId: string; view: View }) {
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const page = mark.current!.closest<HTMLElement>("[role=region]")!;
    page.scrollTop = downOf(sessionId, view);
    const keep = () => keepDown(sessionId, view, page.scrollTop);
    page.addEventListener("scroll", keep, { passive: true });
    return () => page.removeEventListener("scroll", keep);
  }, [sessionId, view]);
  return <span ref={mark} hidden />;
}

/** It is on no list: its machine may not have answered yet. */
function Unlisted({ workspaceId }: { workspaceId: string }) {
  const found = useUnlistedChat(workspaceId);
  if (found === "soon") return <Waiting />;
  return found === "gone" ? <Empty lead={<Icon name="profile" size={20} />} title="This bot no longer exists" /> : <Empty lead={<Icon name="laptop" size={20} />} title={`${found.off} is off`} />;
}
