import { matches, PHONE } from "../../lib/media";

/** What goes up and down in a page: the largest of what does. */
function scrollerIn(page: Element): Element | undefined {
  const size = (one: Element) => one.clientWidth * one.clientHeight;
  return [...page.querySelectorAll("*")]
    .filter((one) => one.scrollHeight > one.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(one).overflowY) && one.checkVisibility())
    .sort((a, b) => size(b) - size(a))[0];
}

/** A tap on the row at the top, where it has nothing of its own, goes to the start of the page, as one on the clock does in the phone's apps: that one no page hears. A chat is read from its end, and stays. */
export function startToStart() {
  addEventListener("click", ({ target }) => {
    if (!matches(PHONE) || !(target instanceof Element) || target.closest("button, a, input")) return;
    const page = target.closest(".win-main > .win-strip")?.parentElement;
    const scroller = page && scrollerIn(page);
    if (!scroller || scroller.matches(".talk-view")) return;
    scroller.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
}
