import type { ReactNode } from "react";
import { Icon, type IconName } from "../../kit/Icon";
import { Spinner } from "../../kit/Signal";
import { useUnfolding } from "./unfolding";

type QuietLineProps = {
  sessionId: string;
  /** Which line of the chat it is, to stay open as it was left. */
  line: string;
  icon: IconName;
  /** Who, or what, and then what was said: as much as fits. */
  what?: string;
  text: string;
  running?: boolean;
  failed?: boolean;
  /** Said darker: it wants the person. */
  unread?: boolean;
  /** It starts open. */
  shown?: boolean;
  /** What it opens onto, if there is more than the line. */
  children?: ReactNode;
};

/** One line of what happened in a chat, with its picture. It opens in place when it holds more. */
export function QuietLine({ sessionId, line: id, icon, what, text, running = false, failed = false, unread = false, shown = false, children }: QuietLineProps) {
  const [open, turn] = useUnfolding(sessionId, id, shown);
  const line = (
    <>
      <span className={`grid w-[15px] flex-none place-items-center ${failed ? "text-bad" : "text-t3"}`}>{running ? <Spinner /> : <Icon name={failed ? "alert" : icon} size={15} />}</span>
      <span className="min-w-0 truncate">
        {what && <span className={unread ? "text-t1" : ""}>{what}</span>}
        {text && <span className={what ? "pl-2 text-t3" : ""}>{text}</span>}
      </span>
    </>
  );
  if (!children) return <div className="chat-line select-text">{line}</div>;
  return (
    <>
      <button type="button" aria-expanded={open} onClick={turn} className="chat-line chat-opens">
        {line}
        <Icon name="chevron-right" size={13} className="chat-chevron" />
      </button>
      {open && <div className="chat-opened">{children}</div>}
    </>
  );
}
