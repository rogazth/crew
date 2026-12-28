import { useEffect, useId, useState, type ComponentProps, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../kit/Button";
import { Card } from "../../kit/Card";
import { Empty } from "../../kit/Empty";
import { SearchField } from "../../kit/Field";
import { FileIcon } from "../../kit/FileIcon";
import { Icon } from "../../kit/Icon";
import { Signal } from "../../kit/Signal";
import { Thing } from "../../kit/Thing";
import { fileOf } from "../../lib/paths";
import { openFile } from "../../state/fileTabs";
import { recentKey, type Recent } from "../../state/recents";
import { openSearch } from "../../state/search";
import { useSessions } from "../../state/sessions";
import { openPlace, openSession, type Place } from "../../state/tabs";
import { askedFor, keepWritten, whileShown, writtenIn } from "./arrival";
import { useFound, useRecent } from "./offered";
import { Option } from "./Option";
import { TOOLS } from "./tools";
import { byMouse } from "../../lib/media";

type Places = Record<Place, { name: string }>;
/** Who a chat is with, drawn as in the sidebar. */
type ChatMark = ComponentType<{ id: string; size: number }>;

/** Opens it in place of the new tab, or goes to where it is open. */
function pick(workspaceId: string, one: Recent) {
  if (one.kind === "session") openSession(workspaceId, one.id, "right");
  else if (one.kind === "file") openFile(workspaceId, { envId: one.envId, path: one.path, side: "right", keep: true });
  else openPlace(workspaceId, one.id, "right");
}

/** The right side's new tab: a field that finds this workspace's chats and places, and under it the tools and what was opened last. */
export function NewTab({ workspaceId, places, Mark }: { workspaceId: string; places: Places; Mark: ChatMark }) {
  const listId = useId();
  const fieldId = useId();
  const [asked] = useState(() => askedFor(workspaceId));
  const [text, setText] = useState(() => writtenIn(workspaceId));
  const [lit, setLit] = useState<string | null>(null);
  const query = text.trim();
  const recent = useRecent(workspaceId, lit !== null);
  const found = useFound(workspaceId, query, places);

  useEffect(() => whileShown(workspaceId, () => document.getElementById(fieldId)?.focus()), [workspaceId, fieldId]);

  const ones = query ? found : recent;
  const picks = [
    ...(query ? [] : TOOLS.map(({ name, open }) => ({ key: name, go: () => open(workspaceId, "right") }))),
    ...ones.map((one) => ({ key: recentKey(one), go: () => pick(workspaceId, one) })),
  ];
  // What was found is there to be picked with Enter. Before that nothing is lit until the arrows or the pointer say.
  const at = Math.max(query ? 0 : -1, picks.findIndex(({ key }) => key === lit));
  const litKey = picks[at]?.key;
  const rowId = (key: string) => `${listId}-${key}`;

  const move = (to: number) => {
    const { key } = picks[(to + picks.length) % picks.length]!;
    setLit(key);
    document.getElementById(rowId(key))?.scrollIntoView({ block: "nearest" });
  };
  const write = (next: string) => {
    setLit(null);
    setText(next);
    keepWritten(workspaceId, next);
  };
  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (key === "Escape" && text) write("");
    else if (key === "ArrowDown" && picks.length) move(at + 1);
    else if (key === "ArrowUp" && picks.length) move(at < 0 ? -1 : at - 1);
    else if (key === "Enter" && picks[at]) picks[at].go();
    else return;
    event.preventDefault();
  };

  /** What a row that can be picked is given. The keys stay in the field. */
  const row = (key: string) => ({
    id: rowId(key),
    lit: key === litKey,
    onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
    onPointerMove: (event: { pointerType: string; movementX: number; movementY: number }) => {
      if (byMouse(event) && (event.movementX || event.movementY)) setLit(key);
    },
    onClick: picks.find((one) => one.key === key)?.go,
  });

  return (
    // It has no title, and its field starts as far down as they do.
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="mx-auto w-full max-w-[592px] flex-none px-4 pt-6 @min-[592px]:pt-10">
        <SearchField
          id={fieldId}
          autoFocus={asked}
          role="combobox"
          aria-label="Search chats and places"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={litKey && rowId(litKey)}
          placeholder="Search chats and places"
          value={text}
          onChange={(event) => write(event.target.value)}
          onKeyDown={press}
          // Two more than the kit's: it is the page's first line, not a control in a form.
          className="min-h-8.5 pl-3"
        />
      </div>
      <div data-fade className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none]">
        <div id={listId} role="listbox" aria-label="Open a tab" onPointerLeave={(event) => byMouse(event) && setLit(null)} className="mx-auto flex max-w-[592px] flex-col gap-5.5 px-4 pt-5.5 pb-8 empty:hidden">
          {!query && (
            <Group name="Tools">
              {TOOLS.map(({ name, picture }) => (
                <Option key={name} lead={<Thing name={picture} size={18} />} name={name} {...row(name)} />
              ))}
            </Group>
          )}
          {ones.length > 0 && (
            <Group name={query ? "Results" : "Recent"}>
              {ones.map((one) =>
                one.kind === "session" ? (
                  <ChatOption key={recentKey(one)} chat={one.id} Mark={Mark} {...row(recentKey(one))} />
                ) : one.kind === "file" ? (
                  <Option key={recentKey(one)} lead={<FileIcon name={one.path} />} name={fileOf(one.path)} {...row(recentKey(one))} title={one.path} />
                ) : (
                  <Option key={recentKey(one)} lead={<Thing name={one.id} size={18} />} name={places[one.id].name} {...row(recentKey(one))} />
                ),
              )}
            </Group>
          )}
        </div>
        {query && ones.length === 0 && (
          <div role="status" className="flex h-full flex-col">
            <Empty lead={<Icon name="search" />} title="No chat or place is called that">
              <Button onClick={() => openSearch(workspaceId, { side: "right", words: text.trim() })}>Search everything</Button>
            </Empty>
          </div>
        )}
      </div>
    </div>
  );
}

function Group({ name, children }: { name: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <span id={id} className="px-3 text-small font-medium text-quiet">
        {name}
      </span>
      <Card>{children}</Card>
    </div>
  );
}

/** A chat reads its own name and light, so one that changes draws its row alone. */
function ChatOption({ chat, Mark, ...rest }: { chat: string; Mark: ChatMark } & Omit<ComponentProps<typeof Option>, "lead" | "name" | "end">) {
  const name = useSessions((state) => state.rows[chat]?.name ?? "");
  const light = useSessions((state) => state.lights[chat]);
  return <Option lead={<Mark id={chat} size={18} />} name={name} end={light && light !== "unread" && <Signal light={light} />} {...rest} />;
}
