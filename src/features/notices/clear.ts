import { matches, PHONE } from "../../lib/media";
import { askCards, onAskCards } from "../../state/askCards";
import { useFrame } from "../../state/frame";

/** Between the notices and what they stand on, as over the composer. */
const GAP = 8;
/** The two that peek behind the first, whether they are there or not: one more does not move them. */
const PEEKS = 20;
/** Between those that stand apart (notices.css). */
const BETWEEN = 10;
/** How many show at once. */
export const SHOWN = 3;

type Box = { left: number; right: number; top: number; bottom: number };
/** A card that waits for an answer, as much of it as is seen, and the view it scrolls in, that ends where the chat's foot starts. */
export type Card = Box & { view: { top: number; bottom: number } };
/** `at`: the line they stand on, or hang from when they go `down`. */
export type Stack = { left: number; right: number; at: number; down: boolean; height: number };

/** The card they would lie on, on that line and that high. */
function under({ left, right, down }: Stack, at: number, height: number, cards: readonly Card[]): Card | undefined {
  const [top, bottom] = down ? [at, at + height] : [at - height, at];
  return cards.find((card) => card.left < right && card.right > left && card.top < bottom && card.bottom > top);
}

/** The line where they lie on no card: their own, or over the cards that are in their way. With no room there, over the chat's foot, where nothing is asked. */
export function clearLine(stack: Stack, cards: readonly Card[]): number {
  const first = under(stack, stack.at, stack.height, cards);
  if (!first) return stack.at;
  const { view } = first;
  if (stack.down) return view.bottom;
  let at = stack.at;
  for (let card: Card | undefined = first; card; card = under(stack, at, stack.height, cards)) at = card.top - GAP;
  return at - stack.height < view.top ? view.bottom + stack.height : at;
}

/** Whether they may stand apart on that line. */
export const mayPart = (stack: Stack, at: number, count: number, cards: readonly Card[]) =>
  !under(stack, at, (stack.height - PEEKS) * count + BETWEEN * (count - 1), cards);

/** `over`: the right side, where it lies over the middle. What it covers of a card is not seen. */
function seen(card: HTMLElement, over: Element | null | undefined): Card[] {
  const view = card.closest(".talk-view")?.getBoundingClientRect();
  if (!view || !card.checkVisibility({ visibilityProperty: true })) return [];
  const { left, right, top, bottom } = card.getBoundingClientRect();
  const end = over && !over.contains(card) ? over.getBoundingClientRect().left : right;
  const box = { left, right: Math.min(right, end), top: Math.max(top, view.top), bottom: Math.min(bottom, view.bottom), view };
  return box.top < box.bottom && box.left < box.right ? [box] : [];
}

/**
 * Keeps the notices off the cards that wait for an answer. It looks only while there are both, and only when one of them came, went or changed
 * its size, or their chat scrolled. `onParts`: whether they may stand apart where they are.
 */
export function keepClear(layer: HTMLElement, onParts: (may: boolean) => void): () => void {
  const stack = layer.querySelector<HTMLElement>(".notices")!;
  const notices = () => stack.querySelectorAll<HTMLElement>(".notice:not([data-limited])");
  let shown = false;

  const place = () => {
    const [first, ...rest] = notices();
    if (!first) return;
    const phone = matches(PHONE);
    const win = layer.closest<HTMLElement>(".win");
    const listed = phone && win?.dataset.peek === "yes";
    const over = win?.dataset.panel === "over" ? win.querySelector(".win-panel") : null;
    const { left, right } = stack.getBoundingClientRect();
    const own: Stack = { left, right, at: layer.getBoundingClientRect().bottom, down: phone, height: first.offsetHeight + PEEKS };
    // The list of a phone lies over the chat.
    const cards = listed ? [] : [...askCards].flatMap((card) => seen(card, over));
    const at = clearLine(own, cards);
    // What is up already glides there, and the first to come starts there.
    if (!shown) stack.style.transition = "none";
    stack.style.translate = at === own.at ? "" : `0 ${at - own.at}px`;
    if (!shown) {
      void stack.offsetHeight;
      stack.style.transition = "";
    }
    shown = true;
    onParts(mayPart(own, at, Math.min(rest.length + 1, SHOWN), cards));
  };

  const sizes = new ResizeObserver(place);
  let scrolls = new AbortController();
  const watch = () => {
    sizes.disconnect();
    scrolls.abort();
    if (notices().length === 0) {
      shown = false;
      return;
    }
    if (askCards.size === 0) return place();
    // It answers for each before the next paint, so there is no need to look now.
    sizes.observe(document.documentElement);
    scrolls = new AbortController();
    for (const card of askCards) {
      sizes.observe(card);
      const view = card.closest(".talk-view");
      if (!view) continue;
      sizes.observe(view);
      if (view.firstElementChild) sizes.observe(view.firstElementChild);
      view.addEventListener("scroll", place, { passive: true, signal: scrolls.signal });
    }
  };

  const come = new MutationObserver(watch);
  come.observe(stack, { childList: true });
  const leaveCards = onAskCards(watch);
  // A side that opens or closes moves them all without a change of size as it ends.
  const leaveFrame = useFrame.subscribe((now, before) => {
    if (askCards.size > 0 && (now.moving !== before.moving || now.peek !== before.peek || now.panelOver !== before.panelOver)) requestAnimationFrame(place);
  });
  watch();
  return () => {
    come.disconnect();
    sizes.disconnect();
    scrolls.abort();
    leaveCards();
    leaveFrame();
  };
}
