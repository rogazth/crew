import { useEffect, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Signal } from "../../kit/Signal";
import { Thing } from "../../kit/Thing";
import { sayCards } from "../../state/hadCards";
import { watchMadeFiles } from "../../state/madeFiles";
import { watchPlans } from "../../state/plans";
import { watchRoutines } from "../../state/routines";
import { openPlace } from "../../state/tabs";
import { markRead } from "../../state/transcriptRead";
import type { ChatMark } from "./Ask";
import { Away } from "./Away";
import { Card, Shapes } from "./Card";
import { useNow, useShown, type Cards } from "./cards";
import { Coming } from "./Coming";
import { compose, isNarrow, KINDS, type Kind } from "./compose";
import { stopFrom, stopsIn } from "./keys";
import { Made } from "./Made";
import { useMoves } from "./moves";
import { Usage } from "./Usage";
import { Waiting } from "./Waiting";
import { byMouse } from "../../lib/media";
import "./overview.css";

const HEADS: Record<Kind, { title: string; picture: ReactNode }> = {
  // Blue is for this and for nothing else here.
  waiting: { title: "Waiting for you", picture: <Signal light="asks" /> },
  away: { title: "While you were away", picture: <Thing name="chats" size={17} /> },
  files: { title: "Files for you", picture: <Thing name="library" size={17} /> },
  coming: { title: "Coming up", picture: <Thing name="routines" size={17} /> },
  usage: { title: "Usage", picture: <Thing name="usage" size={17} /> },
};

/** How many rows show without scrolling. */
const SHOWN: Partial<Record<Kind, number>> = { waiting: 3, away: 4 };

/** How many files stand side by side in a card, by its columns. */
const filesIn = (span: number, alone: boolean) => (alone ? 6 : span === 12 ? 8 : span === 8 ? 5 : 4);

type OverviewProps = {
  workspaceId: string;
  Mark: ChatMark;
  /** What is always there, over the cards. It is one with them for the keys. */
  first: ReactNode;
  /** The keys go back to where one writes. */
  onLeave: () => void;
};

/** Under a new tab's composer: what anyone asks as they open the window. A card is there only while it has something to say. */
export default function Overview({ workspaceId, Mark, first, onLeave }: OverviewProps) {
  const now = useNow();
  useEffect(() => {
    const stops = [watchMadeFiles(workspaceId), watchPlans(workspaceId), watchRoutines(workspaceId)];
    return () => stops.forEach((stop) => stop());
    // Asked again when the person is back after a while.
  }, [workspaceId, now]);
  const [pointed, setPointed] = useState(false);
  const [keyed, setKeyed] = useState(false);
  // The pointer that was left on them is not on them any more once the person writes.
  useEffect(() => {
    if (!pointed) return;
    const writes = () => setPointed(false);
    document.addEventListener("keydown", writes, { once: true });
    return () => document.removeEventListener("keydown", writes);
  }, [pointed]);
  const { cards, late, soon, clear } = useShown(workspaceId, now, pointed || keyed);
  const kinds = cards ? KINDS.filter((kind) => cards[kind].length > 0 || soon.includes(kind)) : [];
  const spans = compose(kinds);
  const order = kinds.join();
  const grid = useMoves(order);
  useEffect(() => {
    if (cards) sayCards(workspaceId, order ? order.split(",") : []);
  }, [workspaceId, cards, order]);

  const press = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const from = event.target as HTMLElement;
    if (!from.matches("[data-stop]") || (event.key !== "Escape" && !event.key.startsWith("Arrow"))) return;
    event.preventDefault();
    const to = stopFrom(event.currentTarget, from, event.key);
    if (to) to.focus();
    else if (event.key === "Escape" || event.key === "ArrowUp") onLeave();
  };
  /** What had the keys is about to go: they pass to what is after it. */
  const passOn = (from: HTMLElement) => {
    const row = from.closest("[role=listitem]");
    const stops = stopsIn(from.closest(".over")!);
    const next = stops.slice(stops.indexOf(from)).find((stop) => !row?.contains(stop)) ?? stops.findLast((stop) => !row?.contains(stop));
    if (next) next.focus();
    else onLeave();
  };

  const bodies: Record<Kind, (ids: Cards[Kind]) => ReactNode> = {
    waiting: (ids) => <Waiting ids={ids} workspaceId={workspaceId} Mark={Mark} onGone={passOn} />,
    away: (ids) => <Away ids={ids} workspaceId={workspaceId} now={now} Mark={Mark} />,
    files: (ids) => <Made ids={ids} workspaceId={workspaceId} now={now} most={filesIn(spans.files!, kinds.length === 1)} />,
    coming: (ids) => <Coming ids={ids} workspaceId={workspaceId} now={now} Mark={Mark} />,
    usage: () => <Usage workspaceId={workspaceId} now={now} />,
  };
  const acts: Partial<Record<Kind, { word: string; does: () => void }>> = {
    away: {
      word: "Mark as read",
      does: () => {
        if (cards) markRead(cards.away);
        clear("away");
        onLeave();
      },
    },
    files: { word: "See all", does: () => openPlace(workspaceId, "library") },
    coming: { word: "See all", does: () => openPlace(workspaceId, "routines") },
  };
  const narrow = kinds.filter(isNarrow).length;
  return (
    <div onKeyDown={press}>
      {first}
      {cards && kinds.length > 0 && (
        <div
          ref={grid}
          role="region"
          aria-label="Overview"
          className="over"
          data-alone={kinds.length === 1 || undefined}
          data-used={pointed || keyed || undefined}
          onPointerMove={(event: PointerEvent) => byMouse(event) && !pointed && (event.movementX || event.movementY) && setPointed(true)}
          onPointerLeave={() => setPointed(false)}
          onFocus={() => setKeyed(true)}
          onBlur={({ currentTarget, relatedTarget }) => currentTarget.contains(relatedTarget) || setKeyed(false)}
        >
          {kinds.map((kind) => (
            <Card key={kind} kind={kind} {...HEADS[kind]} count={cards[kind].length > (SHOWN[kind] ?? Infinity) ? cards[kind].length : undefined} span={spans[kind]!} whole={!isNarrow(kind) || narrow === 1} late={late} act={acts[kind]}>
              {cards[kind].length > 0 ? bodies[kind](cards[kind]) : <Shapes tiles={kind === "files"} />}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
