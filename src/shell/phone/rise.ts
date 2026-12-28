import { scrollOf } from "../../features/chat/scroll";
import { moves as windowMoves } from "../../lib/windowMoves";

/** As the iPhone's keyboard goes. */
const WITH_IT = { duration: 250, easing: "cubic-bezier(0.38, 0.7, 0.125, 1)" };

/** What puts the chat on its way at its end at once: another keyboard, or a finger. */
let arrive = () => {};

/**
 * The keyboard comes over the chat or leaves it, and `change` lays the window out for that, in one step. What is in it goes to its new
 * place with the keyboard: the composer always, and what was said only if it was at its end. Anywhere else what is being read stays.
 */
export function rise(change: () => void) {
  const chat = [...document.querySelectorAll<HTMLElement>(".win .chat")].find((one) => one.checkVisibility());
  const foot = chat?.querySelector<HTMLElement>(".chat-foot");
  if (!chat || !foot || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
  const talk = chat.querySelector<HTMLElement>(".talk");
  const view = talk?.querySelector<HTMLElement>(".talk-view");
  const rows = view?.firstElementChild;
  const places = () => [foot.getBoundingClientRect().top, rows?.getBoundingClientRect().top ?? 0] as const;

  // From where they are, on their way too.
  const before = places();
  arrive();
  change();
  const settle = () => view && scrollOf(view)?.settle();
  settle();
  const after = places();
  const [footBy, rowsBy] = [before[0] - after[0], before[1] - after[1]];
  if (Math.abs(footBy) < 1) return;

  windowMoves(WITH_IT.duration);
  const moves = [foot.animate({ transform: [`translateY(${footBy}px)`, "none"] }, WITH_IT)];
  if (talk && view) {
    talk.style.overflow = "clip";
    const goes = Math.abs(rowsBy) >= 1;
    // It is as high as it was until the composer is over it, and the talk goes up in it.
    const more = Math.max(0, footBy);
    if (more > 0) {
      talk.style.marginBottom = `${-more}px`;
      if (!goes) view.style.paddingBottom = `${parseFloat(getComputedStyle(view).paddingBottom) + more}px`;
      settle();
    }
    if (goes) moves.push(view.animate({ transform: more > 0 ? ["none", `translateY(${-rowsBy}px)`] : [`translateY(${rowsBy}px)`, "none"] }, { ...WITH_IT, fill: "forwards" }));
  }

  const done = () => {
    arrive = () => {};
    view?.removeEventListener("touchstart", done);
    for (const move of moves) move.cancel();
    talk?.style.removeProperty("overflow");
    talk?.style.removeProperty("margin-bottom");
    view?.style.removeProperty("padding-bottom");
    settle();
  };
  arrive = done;
  view?.addEventListener("touchstart", done, { passive: true });
  moves[0]!.onfinish = done;
}
