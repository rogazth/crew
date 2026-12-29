import { useId } from "react";
import { Signal } from "../kit/Signal";
import { useMedia } from "../kit/useMedia";
import { PHONE } from "../lib/media";
import { endPeek } from "../state/frame";
import { useLastLine } from "../state/lastLine";
import { useSessions } from "../state/sessions";
import { isOpen, openSession, useTabs } from "../state/tabs";
import type { News } from "./Beyond";
import { SessionMark } from "./SessionMark";

/** `size`: its face's. `held`: the copy a drag carries (BotHeld.tsx). `asked`: its menu is open. */
type Props = { id: string; workspaceId: string; size: number; held?: boolean; asked?: boolean };

/** What a bot's row and its cell both say. */
function useBot({ id, workspaceId }: Pick<Props, "id" | "workspaceId">) {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  const light = useSessions((state) => state.lights[id]);
  // On a phone the list is the screen itself: nothing in it is the one on screen.
  const phone = useMedia(PHONE);
  const open = useTabs((state) => isOpen(state, workspaceId, id)) && !phone;
  return {
    name,
    light,
    open,
    /** Said by the ink alone, as in a session's row. */
    news: (light === "unread" || light === "asks" || light === "stopped" ? light : undefined) as News | undefined,
    signal: light && light !== "unread" ? <Signal light={light} /> : null,
    go: () => {
      openSession(workspaceId, id);
      endPeek();
    },
  };
}

/** A bot in the list: its face, its name and the last thing said. How high it is, botLayout.ts says. */
export function BotRow(props: Props) {
  const { id, size, held = false, asked = false } = props;
  const { name, open, news, signal, go } = useBot(props);
  const line = useLastLine(id);
  const said = useId();
  return (
    <button
      type="button"
      data-bot={id}
      data-news={news}
      aria-label={name}
      aria-describedby={said}
      aria-current={open ? "page" : undefined}
      title={name}
      onClick={go}
      className={`flex h-(--bot-row) w-full scroll-mt-10 items-center gap-2 rounded-r2 px-(--bot-pad) in-data-phone:gap-3 in-data-phone:rounded-r3 text-left transition-colors duration-120 ${held ? "" : open ? "bg-on" : asked ? "bg-hover" : "hover:bg-hover"}`}
    >
      <span data-bot-face>
        <SessionMark id={id} size={size} looks={!held} />
      </span>
      <span id={said} className="flex min-w-0 flex-1 items-center gap-2">
        <span className="flex min-w-0 flex-1 flex-col">
          <span data-bot-name className={`truncate ${open || news ? "text-t1" : "text-t2"}`}>{name}</span>
          {line && <span className={`truncate text-small transition-colors duration-120 ${news ? "text-t1" : "text-t3"}`}>{line}</span>}
        </span>
        <span className="grid h-[18px] min-w-4 flex-none items-center justify-items-end">{signal}</span>
      </span>
    </button>
  );
}

/** A featured bot: its face, large, its light on the corner, and its name. How high it is, botLayout.ts says. */
export function BotCell(props: Props) {
  const { id, size, held = false, asked = false } = props;
  const { name, light, open, news, signal, go } = useBot(props);
  return (
    <button
      type="button"
      data-bot={id}
      data-news={news}
      aria-label={name}
      aria-current={open ? "page" : undefined}
      title={name}
      onClick={go}
      className={`flex h-(--bot-cell) min-w-0 scroll-mt-10 flex-col items-center gap-1.5 rounded-r3 px-1 pt-2.5 transition-colors duration-120 ${held ? "w-full" : open ? "bg-on" : asked ? "bg-hover" : "hover:bg-hover"}`}
    >
      <span className="relative">
        <span data-bot-face data-corner={signal ? light : undefined}>
          <SessionMark id={id} size={size} looks={!held} />
        </span>
        <span className="absolute -top-0.5 -right-0.5 grid size-3.5 place-items-center in-data-phone:size-4.5">{signal}</span>
      </span>
      <span className={`w-full truncate text-center text-small transition-colors duration-120 ${open || news ? "text-t1" : "text-t2"}`}>{name}</span>
    </button>
  );
}
