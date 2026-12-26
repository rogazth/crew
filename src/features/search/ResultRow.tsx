import { Icon } from "../../kit/Icon";
import { FoundFile, FoundHead, FoundLine, FoundRow, Marked } from "../../kit/FoundRows";
import type { SearchHit } from "../../lib/protocol";
import { excerptOf } from "../../lib/runs";
import type { SearchRow } from "../../lib/searchRows";
import { dayName, momentOf, timeOfDay } from "../../lib/time";
import { useSessions } from "../../state/sessions";
import { useWorkspaces } from "../../state/workspaces";
import type { ChatMark } from "./Search";

type ResultRowProps = { id: string; row: SearchRow; lit: boolean; top: number; Mark: ChatMark; onPress: (twice: boolean) => void };

export function ResultRow({ id, row, lit, top, Mark, onPress }: ResultRowProps) {
  if (row.is === "head") return <FoundHead top={top}>{row.text}</FoundHead>;
  return (
    <FoundRow id={id} top={top} lit={lit} onPress={onPress}>
      {row.is === "chat" && <Chat id={row.chat} Mark={Mark} />}
      {row.is === "said" && <Said hit={row.hit} />}
      {row.is === "file" && <FoundFile path={row.file.path} folder={row.file.folder} />}
      {row.is === "line" && <FoundLine line={row.line} />}
      {row.is === "rest" && <span className="pl-6 text-t3">More in this chat</span>}
      {row.is === "all" && (
        <>
          <span className="min-w-0 flex-1 truncate pl-6 text-t1">{row.of === "messages" ? "More messages" : "More files"}</span>
          <Icon name="chevron-right" size={13} className="flex-none text-quiet" />
        </>
      )}
    </FoundRow>
  );
}

function Chat({ id, Mark }: { id: string; Mark: ChatMark }) {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  const of = useSessions((state) => state.rows[id]?.workspaceId);
  // Its workspace, when it is another one.
  const elsewhere = useWorkspaces(({ list, activeId }) => (of === activeId ? undefined : list.find((one) => one.id === of)?.name));
  return (
    <>
      <span className="grid w-[18px] flex-none grid-cols-[100%] place-items-center">
        <Mark id={id} size={16} />
      </span>
      <span className="min-w-0 truncate font-medium text-t1">{name}</span>
      {elsewhere && <span className="max-w-2/5 flex-none truncate text-small text-t3">{elsewhere}</span>}
    </>
  );
}

/** A clock today, and a day before: when it was, whole, is said by the pointer. */
const whenOf = (at: number) => (dayName(at) === "Today" ? timeOfDay(at) : dayName(at));

function Said({ hit }: { hit: SearchHit }) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate pl-6">
        <Marked runs={excerptOf(hit.snippet)} />
      </span>
      <time title={momentOf(hit.at)} className="flex-none pl-2 text-small text-t3">
        {whenOf(hit.at)}
      </time>
    </>
  );
}
