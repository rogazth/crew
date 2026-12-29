import { ContextMenu } from "@base-ui/react/context-menu";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Heading } from "../kit/Heading";
import { MenuDots } from "../kit/MenuDots";
import { Row } from "../kit/Row";
import { Signal } from "../kit/Signal";
import { hasChatMenu } from "../state/chatDelete";
import { endPeek } from "../state/frame";
import { readPinned, usePinned } from "../state/pinned";
import { useSessions } from "../state/sessions";
import { isOpen, openSession, useTabs } from "../state/tabs";
import { isUnread } from "../state/transcriptRead";
import { Beyond, type News } from "./Beyond";
import { BotSection } from "./BotSection";
import { ChatMenu } from "./ChatMenu";
import { dropOnList } from "./dropPlaces";
import { readIntent } from "./readIntent";
import { ShowMore } from "./ShowMore";
import { useHeldOrder, useShownRows } from "./shownRows";

const SIZE = { most: 14, cut: 12 };

/** The workspace's bots, then its sessions, the one that moved last first. `top` and `foot`: what scrolls with them. */
export function SessionList({ workspaceId, top, foot }: { workspaceId: string; top?: ReactNode; foot?: ReactNode }) {
  const list = useSessions((state) => state.lists[workspaceId]);
  const pins = usePinned((state) => state[workspaceId]);
  const [under, setUnder] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => void readPinned(workspaceId), [workspaceId]);
  const shows = Boolean(list && pins);
  useEffect(() => (shows ? dropOnList(box.current!, workspaceId) : undefined), [shows, workspaceId]);
  useEffect(() => (shows ? readIntent(box.current!) : undefined), [shows, workspaceId]);
  // Both at once: a bot does not show in the list to go up to the grid.
  const bots = (shows && list?.bots) || [];
  const sessions = (shows && list?.sessions) || [];
  const pinned = (pins ?? []).filter((id) => bots.includes(id));
  const rest = bots.filter((id) => !pinned.includes(id));
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={box} className="win-list" onPointerEnter={() => setUnder(true)} onPointerLeave={() => setUnder(false)}>
        {top}
        <Fragment key={workspaceId}>
          {bots.length > 0 && <BotSection workspaceId={workspaceId} pinned={pinned} rest={rest} hold={under} />}
          {sessions.length > 0 && <Sessions workspaceId={workspaceId} ids={sessions} hold={under} />}
        </Fragment>
        {foot}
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
  const [open, setOpen] = useState(false);
  const root = useRef<ContextMenu.Root.Actions>(null);
  /** A finger is on a chat: its menu is ready, whichever opens it, the wait of a long press or the browser's own. */
  const touched = useRef(false);
  const ask = (id: string) => setMenu(({ times }) => ({ on: id, times: times + 1 }));
  return (
    <ContextMenu.Root actionsRef={root} onOpenChange={setOpen}>
      <ContextMenu.Trigger
        render={<section />}
        aria-label="Sessions"
        data-bot-tail
        onContextMenu={(event) => {
          const id = chatAt(event.target);
          if (!id) event.preventBaseUIHandler();
          else if (!touched.current) ask(id);
        }}
        onTouchStart={(event) => {
          const id = chatAt(event.target);
          touched.current = id !== null;
          if (id) ask(id);
          else event.preventBaseUIHandler();
        }}
        onTouchEnd={() => (touched.current = false)}
        onTouchCancel={() => (touched.current = false)}
      >
        <Heading>Sessions</Heading>
        {shown.map((id) => (
          <SessionRow key={id} id={id} workspaceId={workspaceId} asked={open && id === menu.on} />
        ))}
        {long && (all || shown.length < order.length) && <ShowMore all={all} onClick={() => setAll(!all)} />}
      </ContextMenu.Trigger>
      {menu.on && <ChatMenu key={menu.times} id={menu.on} onDone={() => root.current?.close()} />}
    </ContextMenu.Root>
  );
}

/** The chat of the row under it, if that one has a menu. */
function chatAt(target: EventTarget): string | null {
  const id = (target as Element).closest<HTMLElement>("[data-chat-row]")?.dataset.chatRow;
  return id && hasChatMenu(id) ? id : null;
}

/** `asked`: its menu is open. Many are called the same, and what it asks is of this one. */
function SessionRow({ id, workspaceId, asked }: { id: string; workspaceId: string; asked: boolean }) {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  const light = useSessions((state) => state.lights[id]);
  const unread = useSessions((state) => isUnread(state.rows[id]));
  const open = useTabs((state) => isOpen(state, workspaceId, id));
  const news: News | undefined = light === "unread" || light === "asks" || light === "stopped" ? light : undefined;
  return (
    <div data-chat-row={id} className="group/card relative">
      <Row
        data-chat={id}
        name={name}
        title={name}
        current={open}
        data-news={news}
        data-asked={asked || undefined}
        className="data-asked:text-t1 not-aria-[current]:data-asked:bg-hover"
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
      <MenuDots of={name} look="row" only={unread ? undefined : { name: "Delete", icon: "delete" }} className="top-[5px] right-1 [[data-phone]_&]:hidden" />
    </div>
  );
}
