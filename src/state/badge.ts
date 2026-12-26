import { notificationsHost } from "../lib/host";
import type { Session } from "../lib/types";
import { isInFront, onFront } from "./front";
import { noticePrefs } from "./notices";

/** The chats that began to wait for the person while they were somewhere else: to be answered, or read. */
const waiting = new Set<string>();
let sent = 0;

function say() {
  const { enabled, badge } = noticePrefs.now();
  const count = enabled && badge ? waiting.size : 0;
  if (count === sent) return;
  sent = count;
  notificationsHost()?.setBadge({ count });
}

/** Notes that a chat waits, or no longer does. */
export function countWaiting({ id, notifications }: Pick<Session, "id"> & Partial<Session>, is: boolean) {
  if (!is) waiting.delete(id);
  else if (!isInFront() && notifications !== false) waiting.add(id);
  say();
}

/** The Dock's icon counts them. Back in the window, the person sees who waits. */
export function startBadge() {
  noticePrefs.watch(say);
  onFront(() => {
    if (!isInFront()) return;
    waiting.clear();
    say();
  });
}
