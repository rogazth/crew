import { askedAt, type Asked } from "../../../lib/composing";
import { namedIn } from "../../../state/composer";

/** Whose field it is. Another session may take its place, as a new one does once its machine has made it. */
export type Chat = { id: string };

/** The line the caret is on, where it starts in the text, and where the caret is in it. Null: nothing is asked, for there is no one caret, or no keys. */
export type Spot = { line: string; from: number; caret: number } | null;

/** Says what is asked at the caret when that changes. */
export function asker(chat: Chat, onAsked: (asked: Asked | null) => void) {
  // Said once at the start, whatever it is: the field may have been another chat's.
  let said = "";
  let left: number | null = null;
  let spot: Spot = null;
  const look = (now: Spot) => {
    spot = now;
    const here = now && askedAt(now.line, now.caret, now.line.includes("@") ? namedIn(chat.id) : []);
    const asked = here && { ...here, start: here.start + now.from, end: here.end + now.from };
    if (asked?.start !== left) left = null;
    const next = left === null ? asked : null;
    if (JSON.stringify(next) === said) return;
    said = JSON.stringify(next);
    onAsked(next);
  };
  return {
    look,
    /** What is asked is left as the words it is. */
    leave: () => {
      left = (JSON.parse(said || "null") as Asked | null)?.start ?? null;
      look(spot);
    },
  };
}
