import { ContextMenu } from "@base-ui/react/context-menu";
import { useState, type KeyboardEvent } from "react";
import { Heading } from "../kit/Heading";
import { MenuItem, MenuPopup } from "../kit/Menu";
import { placeBot, type Place } from "../state/pinned";
import { openProfile } from "../state/profiles";
import { useSessions } from "../state/sessions";
import { dragBot, moveBots } from "./botDrag";
import { stepped } from "./botLayout";
import { BotCell, BotRow } from "./BotRow";
import { ReadChat } from "./ChatMenu";
import { ShowMore } from "./ShowMore";
import { useHeldOrder, useShownRows } from "./shownRows";
import "./bots.css";

const SIZE = { most: 5, cut: 4 };
const STEP: Record<string, 1 | -1> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };

/**
 * A workspace's bots: the featured ones in a grid, and the rest under it. A bot is moved by dragging it (botDrag.ts), with Alt and
 * the arrows, or pinned from its menu. It reads only what changes which bots there are and where; each one reads what is its own.
 */
export function BotSection({ workspaceId, pinned, rest, hold }: { workspaceId: string; pinned: string[]; rest: string[]; hold: boolean }) {
  const [all, setAll] = useState(false);
  const [on, setOn] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const name = useSessions((state) => (on === null ? undefined : state.rows[on]?.name));
  const [order, holdAgain] = useHeldOrder(rest, hold);
  const { long, shown } = useShownRows(workspaceId, order, SIZE, all);

  const put = (id: string, place: Place) => {
    holdAgain();
    void placeBot(workspaceId, id, place);
  };
  /** Not dragged: it goes there by itself, with the keys. */
  const send = (id: string, place: Place) => {
    const scroller = document.querySelector<HTMLElement>(".win-list")!;
    moveBots(scroller, () => put(id, place));
    // Back in the list, it may be among those a long one does not show.
    const bot = scroller.querySelector<HTMLElement>(`[data-bot="${id}"]`) ?? scroller.querySelector<HTMLElement>("button[data-bot-tail]");
    bot?.focus({ preventScroll: true });
    bot?.scrollIntoView({ block: "nearest" });
  };
  const step = (event: KeyboardEvent<HTMLElement>) => {
    const id = (event.target as HTMLElement).dataset.bot;
    const by = STEP[event.key];
    if (!id || !by || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    const place = stepped(pinned, shown, id, by);
    if (place) send(id, place);
  };

  return (
    <ContextMenu.Root onOpenChange={setOpen}>
      <ContextMenu.Trigger
        render={<section />}
        aria-label="Bots"
        className="relative"
        onPointerDown={(press) => dragBot(press, workspaceId, put)}
        onKeyDown={step}
        onContextMenu={(event) => {
          const id = (event.target as Element).closest<HTMLElement>("[data-bot]")?.dataset.bot;
          if (id) setOn(id);
          else event.preventBaseUIHandler();
        }}
      >
        <Heading>Bots</Heading>
        {pinned.length === 0 && (
          <span aria-hidden className="bot-slot text-small">
            Pin to top
          </span>
        )}
        <div data-bot-cells className="bot-grid">
          {pinned.map((id) => (
            <BotCell key={id} id={id} workspaceId={workspaceId} asked={open && id === on} />
          ))}
        </div>
        <div data-bot-rows>
          {shown.map((id) => (
            <BotRow key={id} id={id} workspaceId={workspaceId} asked={open && id === on} />
          ))}
        </div>
        {long && (all || shown.length < order.length) && <ShowMore all={all} data-bot-tail onClick={() => setAll(!all)} />}
      </ContextMenu.Trigger>
      <MenuPopup label={name}>
        {on !== null && <ReadChat id={on} />}
        {on !== null && (
          <MenuItem icon="profile" onClick={() => openProfile(workspaceId, on)}>
            Profile
          </MenuItem>
        )}
        {on !== null &&
          (pinned.includes(on) ? (
            <MenuItem icon="unpin" onClick={() => send(on, { pinned: false })}>
              Unpin
            </MenuItem>
          ) : (
            <MenuItem icon="pin" onClick={() => send(on, { pinned: true })}>
              Pin to top
            </MenuItem>
          ))}
      </MenuPopup>
    </ContextMenu.Root>
  );
}
