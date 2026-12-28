import { ContextMenu } from "@base-ui/react/context-menu";
import { useEffect, useRef, useState } from "react";
import { Heading } from "../kit/Heading";
import { MenuDots } from "../kit/MenuDots";
import { Row } from "../kit/Row";
import { Signal } from "../kit/Signal";
import { hasChatMenu } from "../state/chatDelete";
import { endPeek } from "../state/frame";
import { readPinned, usePinned } from "../state/pinned";
import { useSessions } from "../state/sessions";
import { isOpen, openSession, useTabs } from "../state/tabs";
import { Beyond, type News } from "./Beyond";
import { BotSection } from "./BotSection";
import { ChatMenu } from "./ChatMenu";
import { ChatNaming } from "./ChatNaming";
import { dropOnList } from "./dropPlaces";
import { readIntent } from "./readIntent";
import { ShowMore } from "./ShowMore";
import { useHeldOrder, useShownRows } from "./shownRows";

const SIZE = { most: 14, cut: 12 };

/** The workspace's bots, then its sessions, the one that moved last first. */
export function SessionList({ workspaceId }: { workspaceId: string }) {
  const list = useSessions((state) => state.lists[workspaceId]);
  const pins = usePinned((state) => state[workspaceId]);
  const [under, setUnder] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => void readPinned(workspaceId), [workspaceId]);
  const shows = Boolean(list && pins);
  useEffect(() => (shows ? dropOnList(box.current!, workspaceId) : undefined), [shows, workspaceId]);
  useEffect(() => (shows ? readIntent(box.current!) : undefined), [shows, workspaceId]);
  // Both at once: a bot does not show in the list to go up to the grid.
  if (!list || !pins) return <div className="win-list" />;
  const pinned = pins.filter((id) => list.bots.includes(id));
  const rest = list.bots.filter((id) => !pinned.includes(id));
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={box} className="win-list" onPointerEnter={() => setUnder(true)} onPointerLeave={() => setUnder(false)}>
        {list.bots.length > 0 && <BotSection workspaceId={workspaceId} pinned={pinned} rest={rest} hold={under} />}
        {list.sessions.length > 0 && <Sessions workspaceId={workspaceId} ids={list.sessions} hold={under} />}
      </div>
      <Beyond list={box} />
    </div>
  );
}

/**
 * The compiler skips a list whole or draws it whole, never row by row. So a group only reads what changes which rows
 * there are, and each row reads what is its own.
 */
function Sessions({ workspaceId, ids, hold }: { workspaceId: string; ids: string[]; hold: boolean }) {
  const [all, setAll] = useState(false);
  const [order] = useHeldOrder(ids, hold);
  const { long, shown } = useShownRows(workspaceId, order, SIZE, all);
  // Each time it is asked for it is another menu, which starts from its lines.
  const [menu, setMenu] = useState({ on: "", times: 0 });
  const [naming, setNaming] = useState<string | null>(null);
  const root = useRef<ContextMenu.Root.Actions>(null);
  return (
    <ContextMenu.Root actionsRef={root}>
      <ContextMenu.Trigger
        render={<section />}
        aria-label="Sessions"
        data-bot-tail
        onContextMenu={(event) => {
          const id = chatAt(event.target);
          if (id) setMenu(({ times }) => ({ on: id, times: times + 1 }));
          else event.preventBaseUIHandler();
        }}
        // A long press has a wait of its own, which opens what was asked for before.
        onTouchStart={(event) => {
          if (!chatAt(event.target)) event.preventBaseUIHandler();
        }}
      >
        <Heading>Sessions</Heading>
        {shown.map((id) => (
          <SessionRow key={id} id={id} workspaceId={workspaceId} naming={id === naming} onNamed={() => setNaming(null)} />
        ))}
        {long && (all || shown.length < order.length) && <ShowMore all={all} onClick={() => setAll(!all)} />}
      </ContextMenu.Trigger>
      {menu.on && <ChatMenu key={menu.times} id={menu.on} onRename={() => setNaming(menu.on)} onDone={() => root.current?.close()} />}
    </ContextMenu.Root>
  );
}

/** The chat of the row under it, if that one has a menu. */
function chatAt(target: EventTarget): string | null {
  const id = (target as Element).closest<HTMLElement>("[data-chat-row]")?.dataset.chatRow;
  return id && hasChatMenu(id) ? id : null;
}

function SessionRow({ id, workspaceId, naming, onNamed }: { id: string; workspaceId: string; naming: boolean; onNamed: () => void }) {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  const light = useSessions((state) => state.lights[id]);
  const open = useTabs((state) => isOpen(state, workspaceId, id));
  const news: News | undefined = light === "unread" || light === "asks" || light === "stopped" ? light : undefined;
  if (naming)
    return (
      <div className="flex min-h-(--row,30px) items-center rounded-r2 bg-on px-1.5 py-[5px]">
        <ChatNaming id={id} onLeave={onNamed} />
      </div>
    );
  return (
    <div data-chat-row={id} className="group/card relative">
      <Row
        data-chat={id}
        name={name}
        title={name}
        current={open}
        data-news={news}
        unread={Boolean(news)}
        end={
          light && light !== "unread" ? (
            // Its ⋯ takes this place.
            <span className="grid transition-opacity duration-120 group-hover/card:opacity-0">
              <Signal light={light} />
            </span>
          ) : null
        }
        onClick={() => {
          openSession(workspaceId, id);
          endPeek();
        }}
      />
      <MenuDots of={name} look="row" className="top-[5px] right-1 [[data-phone]_&]:hidden" />
    </div>
  );
}
