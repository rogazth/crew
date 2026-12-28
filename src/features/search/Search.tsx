import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { Filters } from "../../kit/Filters";
import { MatchField } from "../../kit/MatchField";
import { ListedPage, PageHead } from "../../kit/Page";
import { kindsIn, type Kind } from "../../lib/searchRows";
import { watchEveryChat } from "../../state/paletteReach";
import { ALL, HERE, keepDown, lookFor, lookOf, pickKind, resumeSearch, useHasFiles, useSearch, wasSearchAsked, whileSearchShows } from "../../state/search";
import { takesKeys } from "../../state/takesKeys";
import type { TabSide } from "../../state/tabs";
import { Results } from "./Results";
import { Scopes } from "./Scopes";
import { Untold } from "./Untold";

/** Who a chat is with, drawn as in the sidebar. */
export type ChatMark = ComponentType<{ id: string; size: number }>;

/** What was said and what files say, looked through whole: what is found opens on the other side, and all of it stays here. */
export default function Search({ workspaceId, side, Mark }: { workspaceId: string; side: TabSide; Mark: ChatMark }) {
  const [asked] = useState(() => wasSearchAsked(workspaceId));
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    watchEveryChat();
    resumeSearch(workspaceId);
    // What was looked for last is there, and the next word takes its place.
    if (asked || takesKeys(side)) field.current?.select();
    return whileSearchShows(workspaceId, () => field.current?.select());
  }, [workspaceId, side, asked]);
  return (
    <ListedPage
      label="Search"
      top={
        <>
          <div className="w-full max-w-180">
            <PageHead title="Search">
              <Scopes workspaceId={workspaceId} Mark={Mark} />
            </PageHead>
          </div>
          <div className="mt-5 w-full max-w-180">
            <Words workspaceId={workspaceId} side={side} field={field} />
          </div>
          <div className="mt-3 min-h-7">
            <Kinds workspaceId={workspaceId} />
          </div>
        </>
      }
    >
      <Results workspaceId={workspaceId} side={side} Mark={Mark} field={() => field.current} />
      <Untold workspaceId={workspaceId} />
    </ListedPage>
  );
}

function Words({ workspaceId, side, field }: { workspaceId: string; side: TabSide; field: React.RefObject<HTMLInputElement | null> }) {
  const text = useSearch((state) => lookOf(state, workspaceId).text);
  const matching = useSearch((state) => lookOf(state, workspaceId).matching);
  const inFiles = useSearch((state) => {
    const { kind, scope } = lookOf(state, workspaceId);
    return kind === "files" && (scope === HERE || scope === ALL);
  });
  const files = useHasFiles(workspaceId);
  const press = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !text || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    lookFor(workspaceId, { text: "" });
  };
  return (
    <MatchField
      ref={field}
      aria-label="Search messages and files"
      placeholder="Search messages and files"
      role="combobox"
      aria-expanded
      aria-autocomplete="list"
      aria-controls={`search-${side}`}
      value={text}
      onChange={({ target }) => lookFor(workspaceId, { text: target.value })}
      onKeyDown={press}
      matching={inFiles && files ? matching : null}
      onMatching={(matching) => lookFor(workspaceId, { matching }, true)}
    />
  );
}

const NAMES: Record<Kind, string> = {
  all: "All",
  messages: "Messages",
  files: "Files",
};

/** What it is narrowed to: only when there is something of both, or it was narrowed already. */
function Kinds({ workspaceId }: { workspaceId: string }) {
  const kind = useSearch((state) => lookOf(state, workspaceId).kind);
  const there = useSearch((state) => kindsIn(lookOf(state, workspaceId).landed?.sections ?? []).join());
  const kinds = (["all", "messages", "files"] as const).filter((one) => one === "all" || one === kind || there.includes(one));
  if (kinds.length < 3 && kind === "all") return null;
  const pick = (kind: Kind) => {
    keepDown(workspaceId, 0);
    pickKind(workspaceId, kind);
  };
  return <Filters label="Kind" options={kinds.map((id) => ({ id, label: NAMES[id] }))} value={kind} onChange={pick} />;
}
