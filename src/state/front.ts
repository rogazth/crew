import { notificationsHost } from "../lib/host";

/** Main's word. Null until it says, and where there is none. */
let said: boolean | null = null;
const heard = new Set<() => void>();

/** Whether the window is the one the person is in. `document.hasFocus()` alone says no while the focus is in a page of the browser. */
export const isInFront = (): boolean => said ?? (document.visibilityState === "visible" && document.hasFocus());

/** Hears when that may have changed. The answer ends it. */
export function onFront(hear: () => void): () => void {
  heard.add(hear);
  window.addEventListener("focus", hear);
  window.addEventListener("blur", hear);
  document.addEventListener("visibilitychange", hear);
  return () => {
    heard.delete(hear);
    window.removeEventListener("focus", hear);
    window.removeEventListener("blur", hear);
    document.removeEventListener("visibilitychange", hear);
  };
}

export function startFront() {
  const host = notificationsHost();
  if (!host?.isFront || !host.onFront) return;
  const take = (is: boolean) => {
    said = is;
    for (const hear of [...heard]) hear();
  };
  host.onFront(take);
  void host.isFront().then(take, () => {});
}
