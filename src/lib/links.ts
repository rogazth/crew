import { openUrl } from "./host";

type Pressed = { metaKey: boolean; ctrlKey: boolean };
type Route = (url: string) => boolean;

let route: Route | null = null;

/** Who opens a web address inside the window. It says whether it did. */
export function routeLinks(to: Route) {
  route = to;
}

const IS_MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

/** With this held, a link goes to the default browser. */
export const goesOut = (event: Pressed): boolean => (IS_MAC ? event.metaKey : event.ctrlKey);

/** A link that was pressed: an address of the web opens beside, in the window's browser, and out with ⌘. Anything else goes out. */
export function openLink(url: string, event: Pressed) {
  if (/^https?:/i.test(url) && !goesOut(event) && route?.(url)) return;
  void openUrl(url).catch(() => {});
}
