import { CopyButton } from "../../kit/CopyButton";
import { timeOfDay } from "../../lib/time";

/** When something was said, and copying it: with the pointer on it, or the keys. */
export function MessageActions({ text, at }: { text: string; at: number | undefined }) {
  return (
    <div className="talk-actions">
      {at !== undefined && <time dateTime={new Date(at).toISOString()}>{timeOfDay(at)}</time>}
      <CopyButton text={text} />
    </div>
  );
}
