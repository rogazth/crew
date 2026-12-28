import { getLinks, reconnect } from "../../lib/client/registry";
import { matches, TOUCH } from "../../lib/media";

/** Away for less than this, its sockets can still be good. */
const LONG_MS = 5_000;

/** A phone lets the sockets of a page nobody sees die without a word: back in it, or on another network, all of them open again now. A computer keeps
 *  them behind another tab. */
export function startComingBack() {
  let left: number | null = null;
  const wake = () => {
    left = null;
    for (const { id } of getLinks()) reconnect(id);
  };
  document.addEventListener("visibilitychange", () => {
    if (!matches(TOUCH)) return;
    if (document.visibilityState === "hidden") left ??= Date.now();
    else if (left !== null && Date.now() - left > LONG_MS) wake();
    else left = null;
  });
  // Kept whole while another page was in its place.
  window.addEventListener("pageshow", ({ persisted }) => persisted && wake());
  window.addEventListener("online", wake);
}
