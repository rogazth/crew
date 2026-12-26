import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { MatchField } from "../../kit/MatchField";
import { Segmented } from "../../kit/Segmented";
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
  const [comes] = useState(() => wasSearchAsked(workspaceId) || takesKeys(side));
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    watchEveryChat();
    resumeSearch(workspaceId);
    // What was looked for last is there, and the next word takes its place.
    if (comes) field.current?.select();
    return whileSearchShows(workspaceId, () => field.current?.select());
  }, [workspaceId, comes]);
  return (
    <div role="region" aria-label="Search" className="@container mx-auto flex min-h-0 w-full max-w-[720px] flex-1 flex-col">
      <div className="flex flex-none flex-col gap-1.5 px-2 pt-2 pb-1.5">
        <Words workspaceId={workspaceId} side={side} field={field} />
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <Kinds workspaceId={workspaceId} />
          <Scopes workspaceId={workspaceId} Mark={Mark} />
        </div>
      </div>
      <Results workspaceId={workspaceId} side={side} Mark={Mark} field={() => field.current} />
      <Untold workspaceId={workspaceId} />
    </div>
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

const NAMES: Record<Kind, string> = { all: "All", messages: "Messages", files: "Files" };

/** What it is narrowed to: only when there is something of both, or it was narrowed already. */
function Kinds({ workspaceId }: { workspaceId: string }) {
  const kind = useSearch((state) => lookOf(state, workspaceId).kind);
  const there = useSearch((state) => kindsIn(lookOf(state, workspaceId).landed?.sections ?? []).join());
  const kinds = (["all", "messages", "files"] as const).filter((one) => one === "all" || one === kind || there.includes(one));
  if (kinds.length < 3 && kind === "all") return <span />;
  const pick = (kind: Kind) => {
    keepDown(workspaceId, 0);
    pickKind(workspaceId, kind);
  };
  return <Segmented label="Kind" options={kinds.map((id) => ({ id, label: NAMES[id] }))} value={kind} onChange={pick} />;
}
