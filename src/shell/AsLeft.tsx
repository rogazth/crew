import { useEffectEvent, useLayoutEffect, type ReactNode } from "react";
import { forgetDown, keepPage, leftKey, pageLeft, type FieldLeft, type PageLeft, type Spot } from "../lib/left";
import { hasTab, onTabClosed, sidesOf, useTabs, type Tab, type TabSide } from "../state/tabs";
import { giveBack } from "../state/takesKeys";

/** What has words and a caret. The composer's field answers as a plain one does (composer/rich/richField.ts). */
type Field = (HTMLInputElement | HTMLTextAreaElement) & { inSight?: unknown };
const FIELDS = "input, textarea, [data-write]";

/** A button is called by its words. */
const wordsOf = (element: Element) => (element.matches("button, a") && !element.ariaLabel ? element.textContent : null);
const like = ({ tag, role, label, words }: Omit<Spot, "row" | "nth">, within: Element) =>
  [...within.querySelectorAll<HTMLElement>(`${tag}${role === null ? ":not([role])" : `[role="${role}"]`}${label === null ? "" : `[aria-label="${CSS.escape(label)}"]`}`)].filter((one) => words === null || one.textContent === words);

function spotOf(element: Element, page: Element): Spot {
  const row = element.closest<HTMLElement>("[data-row]");
  const what = { tag: element.tagName.toLowerCase(), role: element.getAttribute("role"), label: element.ariaLabel, words: wordsOf(element) };
  return { ...what, row: row?.dataset.row ?? null, nth: like(what, row ?? page).indexOf(element as HTMLElement) };
}
function findSpot(spot: Spot, page: Element): HTMLElement | undefined {
  const within = spot.row === null ? page : page.querySelector(`[data-row="${CSS.escape(spot.row)}"]`);
  return within ? like(spot, within)[spot.nth] : undefined;
}

function lookAt(page: Element, keys: Element | null, scrolled: ReadonlySet<Element>): PageLeft {
  const fields = [...page.querySelectorAll<Field>(FIELDS)].flatMap((field): FieldLeft[] => {
    // A box to check has none. How far down one with no words is, is not asked: the page would be laid out for it as it goes.
    const { value } = field;
    if (!value) return [];
    const { selectionStart: from, selectionEnd: to, selectionDirection, scrollTop: down, scrollLeft: over, inSight } = field;
    if (from === null || to === null) return [];
    return [{ spot: spotOf(field, page), words: value, from, to, way: selectionDirection ?? "none", down, over, inSight }];
  });
  const boxes = [...scrolled].filter((box) => page.contains(box) && box.closest("[data-row]")).map((box) => ({ spot: spotOf(box, page), down: box.scrollTop, over: box.scrollLeft }));
  return { fields, keys: keys && page.contains(keys) ? spotOf(keys, page) : null, boxes };
}

const NOTHING: PageLeft = { fields: [], keys: null, boxes: [] };

/** The answer is what had the keys: it still is, though they are somewhere else now, as when the arrows only pass by the tab. */
function putBack({ fields, keys, boxes }: PageLeft, page: Element, side: TabSide, scrolled: Set<Element>): Element | undefined {
  const scroll = (box: Element, { down, over }: { down: number; over: number }) => {
    box.scrollTop = down;
    box.scrollLeft = over;
  };
  for (const { spot, ...at } of boxes) {
    const box = findSpot(spot, page);
    if (!box) continue;
    scroll(box, at);
    scrolled.add(box);
  }
  // Before the carets: some fields choose all of their words as the keys come.
  const had = keys ? findSpot(keys, page) : undefined;
  giveBack(side, page, had);
  for (const { spot, words, from, to, way, inSight, ...at } of fields) {
    const field = findSpot(spot, page) as Field | undefined;
    // Written in from somewhere else since, it is another text.
    if (field?.value !== words) continue;
    field.setSelectionRange(from, to, way);
    scroll(field, at);
    if (inSight) field.inSight = inSight;
  }
  return had;
}

/** Each side has a new tab of its own. */
const partsOf = (workspaceId: string, side: TabSide, key: string) => ["tab", workspaceId, key, ...(key === "new" ? [side] : [])];
onTabClosed((workspaceId, key, side) => forgetDown(...partsOf(workspaceId, side, key)));

/**
 * Leaves a tab's page as it was when another takes its place, and as it was again before it is painted when it is come back to: where the caret was
 * in each field, what was chosen, and what had the keys. How far down a page is its own to keep, for it knows what is still to come (kit/useLeft.ts,
 * features/chat/scroll.ts). It is mounted with the page, for its end comes while all of it is still there.
 */
export function AsLeft({ workspaceId, side, tab, children }: { workspaceId: string; side: TabSide; tab: Tab; children: ReactNode }) {
  const of = leftKey(...partsOf(workspaceId, side, tab.key));
  const back = useEffectEvent((page: Element, scrolled: Set<Element>) => putBack(pageLeft(of) ?? NOTHING, page, side, scrolled));
  const keep = useEffectEvent((page: Element, keys: Element | null, scrolled: ReadonlySet<Element>) => {
    // One that closed, or gave its place to another, is left nowhere.
    if (hasTab(sidesOf(useTabs.getState(), workspaceId), side, tab.key)) keepPage(of, lookAt(page, keys, scrolled));
  });
  useLayoutEffect(() => {
    const page = document.querySelector(`${side === "right" ? ".win-panel" : ".win-main"} [role=tabpanel]`)!;
    const scrolled = new Set<Element>();
    let keys = back(page, scrolled) ?? (page.contains(document.activeElement) ? document.activeElement : null);
    // On what is over the page they are still its own, and on the strip or the sidebar the person is on their way out of it.
    const come = ({ target }: Event) => {
      const at = target as Element;
      if (page.contains(at)) keys = at;
      // A page of the browser lies over its tab, and is not in it.
      else if (at.closest<HTMLElement>(".pg")?.dataset.side === side) keys = null;
    };
    const go = ({ relatedTarget }: FocusEvent) => {
      // Pressed on nothing. A window that is left keeps its own.
      if (!relatedTarget && document.hasFocus()) keys = null;
    };
    const scroll = ({ target }: Event) => target instanceof Element && scrolled.add(target);
    document.addEventListener("focusin", come);
    page.addEventListener("focusout", go as EventListener);
    page.addEventListener("scroll", scroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("focusin", come);
      page.removeEventListener("focusout", go as EventListener);
      page.removeEventListener("scroll", scroll, true);
      keep(page, keys, scrolled);
    };
  }, [side]);
  return children;
}
