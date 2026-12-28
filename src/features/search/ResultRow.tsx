import type { ReactNode } from "react";
import { FileIcon } from "../../kit/FileIcon";
import { FoundHead, FoundRow, Marked } from "../../kit/FoundRows";
import { Icon } from "../../kit/Icon";
import { lineRuns } from "../../lib/fileFind";
import { fileOf } from "../../lib/paths";
import type { SearchHit } from "../../lib/protocol";
import type { SearchRow } from "../../lib/searchRows";
import { dayName, momentOf } from "../../lib/time";
import { useSessions } from "../../state/sessions";
import { useWorkspaces } from "../../state/workspaces";
import { toldBy, whenOf } from "./geometry";
import type { ChatMark } from "./Search";

type ResultRowProps = {
  id: string;
  row: SearchRow;
  lit: boolean;
  top: number;
  height: number;
  /** How many lines of text it has room for. */
  lines: number;
  /** A line over it, from the one before. */
  parted: boolean;
  Mark: ChatMark;
  onLight: () => void;
  onPress: (twice: boolean) => void;
};

/** A row of the list, as high as geometry.ts says. */
export function ResultRow({ id, row, lit, top, height, lines, parted, Mark, onLight, onPress }: ResultRowProps) {
  if (row.is === "head") return <FoundHead top={top}>{row.text}</FoundHead>;
  return (
    <FoundRow id={id} top={top} height={height} lit={lit} onLight={onLight} onPress={onPress}>
      {parted && <i aria-hidden className="absolute top-0 right-2 left-11.5 h-px -translate-y-px bg-line" />}
      {row.is === "chat" && <Chat id={row.chat} last={row.last} Mark={Mark} />}
      {row.is === "said" && <Said hit={row.hit} last={row.last} lines={lines} />}
      {row.is === "file" && <File path={row.file.path} folder={row.file.folder} />}
      {row.is === "line" && (
        <>
          <span className="mr-1 w-7 flex-none self-start pt-0.5 text-right font-mono text-code text-quiet">{row.line.line}</span>
          <span className="min-w-0 flex-1 self-start pt-0.5 font-mono text-code wrap-anywhere whitespace-normal line-clamp-2" style={{ WebkitLineClamp: lines }}>
            <Marked runs={lineRuns(row.line)} />
          </span>
        </>
      )}
      {row.is === "rest" && <Rest>More in this chat</Rest>}
      {row.is === "all" && (
        <Rest>
          {row.of === "messages" ? "More messages" : "More files"}
          <Icon name="chevron-right" size={13} />
        </Rest>
      )}
    </FoundRow>
  );
}

/** The way to what is not here. */
const Rest = ({ children }: { children: ReactNode }) => <span className="flex min-w-0 items-center gap-1 pl-9.5 font-medium">{children}</span>;

/** What leads a chat or a file, as wide in both: the words under it start where its name does. */
const Lead = ({ bare = false, children }: { bare?: boolean; children: ReactNode }) => <span className={`mr-1 grid size-7 flex-none place-items-center rounded-r2 ${bare ? "" : "bg-box"}`}>{children}</span>;

const Name = ({ children, under }: { children: string; under?: string | undefined }) => (
  <span className="flex min-w-0 flex-1 flex-col">
    <span className="truncate text-head font-medium text-t1">{children}</span>
    {under && <span className="truncate text-small text-t3">{under}</span>}
  </span>
);

function Chat({ id, last, Mark }: { id: string; last: number; Mark: ChatMark }) {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  const isBot = useSessions((state) => state.rows[id]?.kind === "bot");
  const of = useSessions((state) => state.rows[id]?.workspaceId);
  // Its workspace, when it is another one.
  const elsewhere = useWorkspaces(({ list, activeId }) => (of === activeId ? undefined : list.find((one) => one.id === of)?.name));
  return (
    <>
      <Lead bare={isBot}>
        <Mark id={id} size={28} />
      </Lead>
      <Name under={elsewhere}>{name}</Name>
      <span className="flex-none pr-0.5 pl-2 text-small text-t3">{dayName(last)}</span>
    </>
  );
}

function File({ path, folder }: { path: string; folder: string }) {
  const name = fileOf(path);
  return (
    <span title={path} className="flex min-w-0 flex-1 items-center gap-1.5">
      <Lead>
        <FileIcon name={name} size={18} />
      </Lead>
      <Name under={folder}>{name}</Name>
    </span>
  );
}

/** When it was, whole, is said by the pointer. */
function Said({ hit, last, lines }: { hit: SearchHit; last: number; lines: number }) {
  const { you, runs } = toldBy(hit);
  return (
    <>
      <span className="min-w-0 flex-1 self-start pt-[7px] pl-9.5 leading-5 whitespace-normal wrap-anywhere line-clamp-2" style={{ WebkitLineClamp: lines }}>
        {you && <span className="text-t3">{you}</span>}
        <Marked runs={runs} />
      </span>
      <time title={momentOf(hit.at)} className="flex-none self-start pt-[7px] pr-0.5 pl-2.5 text-small leading-5 text-t3 tabular-nums">
        {whenOf(hit.at, last)}
      </time>
    </>
  );
}
