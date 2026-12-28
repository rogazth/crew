import { byMouse } from "../lib/media";
import { readAhead } from "../state/transcripts";

/** The pointer passes over a chat in less than this. */
const RESTS_MS = 80;

/**
 * Reads the chat the pointer rests on, or presses, in a list of them: it is what will be opened next. One at a time, and never one that nobody went
 * to: an older crewd keeps every chat it was asked for. Answers what stops it.
 */
export function readIntent(list: HTMLElement): () => void {
  let on: string | undefined;
  let letGo: (() => void) | null = null;
  let resting: ReturnType<typeof setTimeout> | undefined;

  const read = () => {
    clearTimeout(resting);
    letGo ??= readAhead(on!);
  };
  const leave = () => {
    clearTimeout(resting);
    letGo?.();
    [on, letGo] = [undefined, null];
  };
  const over = ({ target }: Event) => {
    const { chat, bot } = (target as Element).closest<HTMLElement>("[data-chat], [data-bot]")?.dataset ?? {};
    const id = chat ?? bot;
    if (id === on) return;
    leave();
    on = id;
    if (id) resting = setTimeout(read, RESTS_MS);
  };
  /** A finger that goes by scrolls the list, and rests on nothing. */
  const moved = (event: PointerEvent) => byMouse(event) && over(event);
  const press = (event: Event) => {
    over(event);
    if (on) read();
  };

  list.addEventListener("pointerover", moved);
  list.addEventListener("pointerdown", press);
  list.addEventListener("pointerleave", leave);
  return () => {
    leave();
    list.removeEventListener("pointerover", moved);
    list.removeEventListener("pointerdown", press);
    list.removeEventListener("pointerleave", leave);
  };
}
