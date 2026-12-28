import { notificationsHost } from "../lib/host";

/** The ref of a menu: it goes when the person leaves for another app, as the system's own do. One that is typed in stays. */
export function closesBehind(popup: HTMLElement | null) {
  if (!popup) return;
  const close = () => {
    if (document.activeElement?.matches("input, textarea") && popup.contains(document.activeElement)) return;
    popup.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  };
  // `blur` alone also comes as the focus goes to a page of the browser, whose press closes it already.
  const host = notificationsHost();
  if (host?.onFront) return host.onFront((is) => is || close());
  window.addEventListener("blur", close);
  return () => window.removeEventListener("blur", close);
}
