import { plainMentions } from "../../lib/crewRefs";
import { clock } from "../../lib/time";
import { CopyButton } from "./CopyButton";

/**
 * A message's copy button and the time it was said: the same pair beside your
 * bubble and under the agent's answer, read from the side the message sits on.
 */
export function MessageActions({
  text,
  at,
  side,
  className,
  pending = false,
}: {
  text?: string | undefined;
  at?: number | undefined;
  /** `end`: right of the chat, the time before the button; `start`: the button first. */
  side: "start" | "end";
  className?: string;
  /** Not there yet (the words are still arriving), but the room for it is: the bubble beside it does not change width when it lands. */
  pending?: boolean;
}) {
  const copy = text ? <CopyButton text={plainMentions(text)} className="crew-copy" /> : null;
  const time = at !== undefined ? <span className="cursor-default text-[11.5px] leading-4 text-text-muted tabular-nums">{clock(at)}</span> : null;
  return (
    <span className={`flex items-center gap-2${className ? ` ${className}` : ""}`} {...(pending ? { "data-pending": "" } : {})}>
      {side === "end" ? time : copy}
      {side === "end" ? copy : time}
    </span>
  );
}
