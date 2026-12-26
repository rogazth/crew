import { useDeferredValue, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { Glide } from "../../../kit/Glide";
import { Icon, type IconName } from "../../../kit/Icon";
import { Mark } from "../../../kit/Mark";
import { ITEM } from "../../../kit/popup";
import { closest, commandsFor, named, type Asked } from "../../../lib/composing";
import { apart } from "../../../lib/apart";
import { ago, momentOf } from "../../../lib/time";
import type { ProjectFile, Session } from "../../../lib/types";
import { envOfSession } from "../../../lib/client/registry";
import { seen } from "../../../lib/seen";
import { machineName } from "../../../state/machines";
import { BotFace } from "../../../state/BotFace";
import { filesKey, readCommands, readProjectFiles, useCommands, useProjectFiles } from "../../../state/composerCommands";
import { namedIn } from "../../../state/composer";
import { useSessions } from "../../../state/sessions";
import { lead, light } from "./sheetKeys";

export type Pick = { kind: "word"; word: string } | { kind: "who"; who: { id: string; name: string } } | { kind: "file"; file: ProjectFile } | { kind: "crew"; name: string } | { kind: "add"; what: "files" | "@" | "/" };

type Row = {
  key: string;
  picture: ReactNode;
  name: string;
  /** What it writes. */
  word?: string;
  aside?: string;
  title?: string;
  pick: () => void;
};

type SheetProps = {
  sessionId: string;
  asked: Asked | "add";
  onPick: (pick: Pick) => void;
  /** It has all it will have for what is asked, be it nothing: until then a key that picks would pick from before. */
  onReady: () => void;
};

/** What `@` and `/` find, or what + adds, above the composer and as wide as it. The keys stay in the field (sheetKeys.ts). */
export default function Sheet({ sessionId, asked, onPick, onReady }: SheetProps) {
  if (asked === "add") return <Adds onPick={onPick} onReady={onReady} />;
  const rest = { sessionId, asked, query: asked.query, onPick, onReady };
  return asked.sign === "@" ? <Mentions {...rest} /> : <Commands {...rest} />;
}

const ADDS = [
  { what: "files", name: "Attach files", icon: "attach" },
  { what: "@", name: "Mention", icon: "mention" },
  { what: "/", name: "Use a skill", icon: "skill" },
] as const;

function Adds({ onPick, onReady }: Omit<SheetProps, "sessionId" | "asked">) {
  return <Rows label="Add" of="add" ready onReady={onReady} rows={ADDS.map(({ what, name, icon }) => ({ key: what, name, picture: <Icon name={icon} size={15} />, pick: () => onPick({ kind: "add", what }) }))} />;
}

const PEOPLE = 6;
const FILES = 8;

type ListProps = { sessionId: string; asked: Asked; query: string; onPick: (pick: Pick) => void; onReady: () => void };

/** Of two with one name, where each is, or when it moved, or what was said last in it. */
const FACTS = [
  ({ id }: Session) => machineName(envOfSession(id)),
  ({ updatedAt }: Session) => ago(updatedAt),
  ({ lastMessage }: Session) => lastMessage?.text,
  ({ createdAt }: Session) => `Made ${momentOf(createdAt).toLowerCase()}`,
];

const rowsNow = () => useSessions.getState().rows;

function Mentions({ sessionId, asked, query, onPick, onReady }: ListProps) {
  const looked = useDeferredValue(query);
  const lists = useSessions((state) => state.lists[state.rows[sessionId]?.workspaceId ?? ""]);
  const files = useProjectFiles((state) => state[filesKey(sessionId)]);
  useEffect(() => void readProjectFiles(sessionId), [sessionId]);
  const here = new Map(namedIn(sessionId).map((one) => [one.id, one]));
  const rows = rowsNow();
  const people = named(looked, [...(lists?.bots ?? []), ...(lists?.sessions ?? [])].flatMap((id) => here.get(id) ?? []), PEOPLE);
  const facts = apart(people.map(({ id }) => rows[id]!), ({ name }) => name, FACTS);
  const found = looked.trim() ? closest(looked.trim(), files ?? [], (file) => file.relative, FILES) : [];
  return (
    <Rows
      label="Mentions"
      of={asked}
      ready={looked === query && (people.length > 0 || files !== undefined || !looked.trim())}
      onReady={onReady}
      rows={[
        ...people.map(({ id, name }, at) => ({
          key: id,
          name,
          word: `@${name}`,
          picture: rows[id]?.kind === "bot" ? <BotFace sessionId={id} size={18} /> : <Mark provider={rows[id]?.provider ?? ""} />,
          ...(facts[at] && { aside: seen(facts[at]) }),
          pick: () => onPick({ kind: "who", who: { id, name } }),
        })),
        ...found.map((file) => ({
          key: file.path,
          name: file.name,
          aside: file.relative.slice(0, -file.name.length - 1),
          title: file.path,
          picture: <Icon name="file" size={15} />,
          pick: () => onPick({ kind: "file", file }),
        })),
      ]}
    />
  );
}

/** Where the words of a command open what there is to choose. */
const CREW: Record<string, { name: string; icon: IconName }> = { model: { name: "Change the model", icon: "bot" }, access: { name: "Change permissions", icon: "auto" } };

function Commands({ sessionId, asked, query, onPick, onReady }: ListProps) {
  const entries = useCommands((state) => state[sessionId]);
  useEffect(() => void readCommands(sessionId), [sessionId]);
  const rows = commandsFor(entries ?? [], query, asked.start === 0).map((entry): Row => {
    const crew = entry.kind === "crew" ? CREW[entry.name] : undefined;
    return {
      key: `${entry.kind} ${entry.name}`,
      name: crew?.name ?? `/${entry.name}`,
      ...(!crew && { word: `/${entry.name}` }),
      ...(entry.argumentHint && { aside: entry.argumentHint }),
      title: entry.description,
      picture: <Icon name={crew?.icon ?? (entry.kind === "skill" ? "skill" : "command")} size={15} />,
      pick: () => onPick(crew ? { kind: "crew", name: entry.name } : { kind: "word", word: `/${entry.name} ` }),
    };
  });
  return <Rows label="Commands and skills" of={asked} ready={entries !== undefined} onReady={onReady} rows={rows} />;
}

/** The first row is lit each time the list is another. */
function Rows({ label, of, ready, onReady, rows }: { label: string; of: Asked | "add"; ready: boolean; onReady: () => void; rows: readonly Row[] }) {
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const some = rows.length > 0;
  const said = rows.map((row) => row.key).join("\0");
  useLayoutEffect(() => {
    const first = list.current?.querySelector<HTMLElement>("[role=option]");
    if (first) light(list.current!, first);
    first?.scrollIntoView({ block: "nearest" });
  }, [said]);
  useLayoutEffect(() => (some ? lead(list.current!) : undefined), [some]);
  const tell = useEffectEvent(onReady);
  useEffect(() => {
    if (ready) tell();
  }, [ready, of]);
  if (!some) return null;
  return (
    <div className="sheet">
      <div ref={list} id={id} role="listbox" aria-label={label} data-fade className="sheet-rows">
        <Glide />
        {rows.map((row, at) => (
          <div
            key={row.key}
            id={`${id}-${at}`}
            role="option"
            aria-selected={false}
            title={row.title}
            data-word={row.word}
            className={ITEM}
            // The keys stay in the field.
            onMouseDown={(event) => event.preventDefault()}
            onPointerMove={(event) => (event.movementX || event.movementY) && light(list.current!, event.currentTarget)}
            onClick={row.pick}
          >
            <span className="grid w-5 flex-none place-items-center text-t3">{row.picture}</span>
            <span className="min-w-0 truncate">{row.name}</span>
            {row.aside && <span className="min-w-0 flex-1 truncate text-label text-t3">{row.aside}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
