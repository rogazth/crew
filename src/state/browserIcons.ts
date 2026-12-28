import { create } from "zustand";
import { browserHost } from "../lib/host";

/** How many are held: the oldest goes. */
const HELD = 200;
/** What a page names as its icon to say that it has none. */
const NONE = "data:,";

/** Each site's icon by where it may be, as main fetched it: the window loads nothing from outside. Null: none could be had. */
const useIcons = create<Record<string, string | null>>()(() => ({}));
const asking = new Set<string>();

const hostOf = (page: string) => URL.parse(page)?.host ?? "";
/** By its site too: what one may ask for, another may not. */
const keyOf = (urls: readonly string[], page: string) => [hostOf(page), ...urls].join(" ");

/** The first that can be had, and else the one a site has with no page saying so. */
async function find(urls: readonly string[], page: string, isPrivate: boolean): Promise<string | null> {
  const usual = urls.includes(NONE) ? null : URL.parse("/favicon.ico", page)?.href;
  for (const url of new Set([...urls, ...(usual ? [usual] : [])])) {
    const icon = await browserHost()?.favicon(url, isPrivate, page).catch(() => null);
    if (icon) return icon;
  }
  return null;
}

function ask(key: string, urls: readonly string[], page: string, isPrivate: boolean) {
  if (asking.has(key)) return;
  asking.add(key);
  void find(urls, page, isPrivate).then((icon) => {
    useIcons.setState((held) => Object.fromEntries([...Object.entries(held).slice(1 - HELD), [key, icon]]), true);
    asking.delete(key);
  });
}

/** Those that could not be had are asked for again where they are drawn: a site's, when a page of it is gone to, or all. */
export function askAgain(page?: string) {
  const site = page === undefined ? "" : `${hostOf(page)} `;
  const held = Object.entries(useIcons.getState());
  const left = held.filter(([key, icon]) => icon !== null || !key.startsWith(site));
  if (left.length < held.length) useIcons.setState(Object.fromEntries(left), true);
}
// Tabs that were drawn with no network.
globalThis.addEventListener?.("online", () => askAgain());

/** The icon a page says, as an address the window can draw, once it is here. */
export function useIcon(urls: readonly string[] | undefined, page = "", isPrivate = false): string | null {
  return useIcons((held) => {
    if (!urls?.length) return null;
    const key = keyOf(urls, page);
    const icon = held[key];
    if (icon === undefined) ask(key, urls, page, isPrivate);
    return icon ?? null;
  });
}

/** A site's icon, if one of its pages brought it already: nothing is asked for. */
export function heldIcon(url: string): string | null {
  const site = `${hostOf(url)} `;
  return Object.entries(useIcons.getState()).find(([key, icon]) => icon !== null && key.startsWith(site))?.[1] ?? null;
}
