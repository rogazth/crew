import type { WebContents } from "electron";
import { LEAVE } from "../../src/lib/browser/bridge";

/** How long a page that was told to go has to do it. */
const GOING_MS = 5000;

/** Pages the person said to leave, on their way out: they are not asked again. */
const going = new Map<number, ReturnType<typeof setTimeout>>();

export const isGoing = (contents: WebContents): boolean => going.has(contents.id);

/** Sends the page where it was going, and lets it leave this time. */
export function letGo(contents: WebContents): void {
  arrived(contents);
  going.set(
    contents.id,
    setTimeout(() => going.delete(contents.id), GOING_MS),
  );
  contents.send(LEAVE);
}

/** What is done instead of asking whether a page may be left, when it is main that loads it again: by the page. */
const instead = new Map<number, () => void>();

/** Main is about to load a page again. `held`: it has something to lose, and stayed; null lets it go whatever it has. */
export function stayInstead(contents: WebContents, held: (() => void) | null): void {
  arrived(contents);
  if (held) instead.set(contents.id, held);
  else going.set(contents.id, setTimeout(() => going.delete(contents.id), GOING_MS));
}

/** Whether main asks for itself about a page that stayed. */
export function heldForMain(contents: WebContents): boolean {
  const held = instead.get(contents.id);
  instead.delete(contents.id);
  held?.();
  return held !== undefined;
}

/** It went, or is no more. */
export function arrived(contents: WebContents): void {
  instead.delete(contents.id);
  clearTimeout(going.get(contents.id));
  going.delete(contents.id);
}

/** The part of the page's `navigation` this reads: where it is told to go, before it is asked whether it may leave. */
type Navigate = Event & { destination: { url: string; sameDocument: boolean }; formData: FormData | null; sourceElement?: Element | null };
type Going = { url: string; form: HTMLFormElement | null };

/**
 * In the page's preload: keeps where a page that did not let go was going, so it can go there on a yes. The page's own
 * links and scripts say it here as they leave. What the window asked for does not, and is asked of the window again.
 */
export function watchLeaving(page: Window, onLeave: (listener: () => void) => void, askWindow: () => void): void {
  let now: Going | null = null;
  let held: Going | null = null;
  const navigation = (page as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener("navigate", (event) => {
    const { destination, formData, sourceElement } = event as Navigate;
    if (destination.sameDocument) return;
    const form = formData && sourceElement ? ((sourceElement as HTMLButtonElement).form ?? sourceElement.closest("form")) : null;
    now = { url: destination.url, form };
    // It leaves, or is held, in this same step.
    page.setTimeout(() => (now = null), 0);
  });
  page.addEventListener("beforeunload", () => (held = now));
  onLeave(() => {
    if (!held) askWindow();
    else if (held.form?.isConnected) held.form.submit();
    else page.location.assign(held.url);
    held = null;
  });
}
