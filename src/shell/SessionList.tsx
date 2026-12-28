import { useEffect, useRef, useState } from "react";
import { Heading } from "../kit/Heading";
import { Row } from "../kit/Row";
import { Signal } from "../kit/Signal";
import { endPeek } from "../state/frame";
import { readPinned, usePinned } from "../state/pinned";
import { useSessions } from "../state/sessions";
import { isOpen, openSession, useTabs } from "../state/tabs";
import { Beyond, type News } from "./Beyond";
import { BotSection } from "./BotSection";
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
  return (
    <section aria-label="Sessions" data-bot-tail>
      <Heading>Sessions</Heading>
      {shown.map((id) => (
        <SessionRow key={id} id={id} workspaceId={workspaceId} />
      ))}
      {long && (all || shown.length < order.length) && <ShowMore all={all} onClick={() => setAll(!all)} />}
    </section>
  );
}

function SessionRow({ id, workspaceId }: { id: string; workspaceId: string }) {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  const light = useSessions((state) => state.lights[id]);
  const open = useTabs((state) => isOpen(state, workspaceId, id));
  const news: News | undefined = light === "unread" || light === "asks" || light === "stopped" ? light : undefined;
  return (
    <Row
      data-chat={id}
      name={name}
      title={name}
      current={open}
      data-news={news}
      unread={Boolean(news)}
      end={light && light !== "unread" ? <Signal light={light} /> : null}
      onClick={() => {
        openSession(workspaceId, id);
        endPeek();
      }}
    />
  );
}
