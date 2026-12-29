import { ContextMenu } from "@base-ui/react/context-menu";
import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { Heading } from "../kit/Heading";
import { MenuItem, MenuPopup } from "../kit/Menu";
import { liftable } from "../kit/pull";
import { useMedia } from "../kit/useMedia";
import { PHONE } from "../lib/media";
import { placeBot, type Place } from "../state/pinned";
import { openProfile } from "../state/profiles";
import { useSessions } from "../state/sessions";
import { dragBot, moveBots } from "./botDrag";
import { DESK, HAND, inStyle, stepped } from "./botLayout";
import { BotCell, BotRow } from "./BotRow";
import { ReadChat } from "./ChatMenu";
import { useHeldOrder } from "./shownRows";
import "./bots.css";

const STEP: Record<string, 1 | -1> = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };

/**
 * A workspace's bots: the featured ones in a grid, and the rest under it. A bot is moved by dragging it (botDrag.ts), on a phone
 * once a finger has stayed on it, with Alt and the arrows, or pinned from its menu. It reads only what changes which bots there are and where; each one reads what is its own.
 */
export function BotSection({ workspaceId, pinned, rest, hold }: { workspaceId: string; pinned: string[]; rest: string[]; hold: boolean }) {
  const [on, setOn] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const name = useSessions((state) => (on === null ? undefined : state.rows[on]?.name));
  const sizes = useMedia(PHONE) ? HAND : DESK;
  const [order, holdAgain] = useHeldOrder(rest, hold);

  const put = (id: string, place: Place) => {
    holdAgain();
    void placeBot(workspaceId, id, place);
  };
  /** Not dragged: it goes there by itself, with the keys. */
  const send = (id: string, place: Place) => {
    const scroller = document.querySelector<HTMLElement>(".win-list")!;
    moveBots(scroller, () => put(id, place));
    const bot = scroller.querySelector<HTMLElement>(`[data-bot="${id}"]`);
    bot?.focus({ preventScroll: true });
    bot?.scrollIntoView({ block: "nearest" });
  };
  const step = (event: KeyboardEvent<HTMLElement>) => {
    const id = (event.target as HTMLElement).dataset.bot;
    const by = STEP[event.key];
    if (!id || !by || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    const place = stepped(pinned, order, id, by);
    if (place) send(id, place);
  };

  return (
    <ContextMenu.Root onOpenChange={setOpen}>
      <ContextMenu.Trigger
        ref={liftable}
        render={<section />}
        aria-label="Bots"
        className="relative"
        style={inStyle(sizes) as CSSProperties}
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
            <BotCell key={id} id={id} size={sizes.big} workspaceId={workspaceId} asked={open && id === on} />
          ))}
        </div>
        <div data-bot-rows>
          {order.map((id) => (
            <BotRow key={id} id={id} size={sizes.face} workspaceId={workspaceId} asked={open && id === on} />
          ))}
        </div>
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
