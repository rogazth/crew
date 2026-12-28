import { rise } from "./rise";

/** Less than this gone from the foot of the screen is the browser's own bar, not a keyboard. */
const LEAST = 120;
/** By then a keyboard that was coming, or leaving, is where it stays. */
const SETTLED = 700;
/** How long after a finger a field that takes the focus calls the keyboard. */
const BY_HAND = 1000;

const WRITTEN = "textarea, [contenteditable]:not([contenteditable=false]), input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=file], [type=color])";
/** How high it was, by how wide the screen is: lying down it is another. */
const kept = () => `crew:keyboard:${document.documentElement.clientWidth}`;

/**
 * An iPhone lays its keyboard over the window, which goes on as high as it was, and says so only once it is there. Other browsers make the
 * window less high (`interactive-widget`, dev/phone/head.html). Either way what counts is how much of the whole window is covered: it is told
 * to the window (phone.css) and to its drawers (kit/drawer.css), as the keyboard starts to come, from how high it was the last time, and put
 * right when the browser says it.
 *
 * `--whole`: how high the window is with no keyboard. `--covered`: how much of that the keyboard has. `--seen-*`: what is left.
 * `data-keyboard`: whose the field is, the `win`'s or a `drawer`'s, for what is under a drawer stays as it is.
 */
export function followKeyboard() {
  const view = window.visualViewport;
  if (!view) return;
  const root = document.documentElement;
  let whole = root.clientHeight;
  let wide = root.clientWidth;
  let touched = -BY_HAND;
  /** What is taken to be covered until the browser says it. */
  let ahead: number | null = null;
  let waiting = 0;
  /** What the window was last laid out for. */
  let laid = 0;

  /** What the browser says is covered. With the page zoomed in, less of it is seen for another reason. */
  const covered = () => {
    const high = root.clientHeight;
    if (high >= whole - LEAST || root.clientWidth !== wide) [whole, wide] = [high, root.clientWidth];
    const gone = whole - view.height;
    return Math.abs(view.scale - 1) < 0.02 && gone > LEAST ? gone : 0;
  };
  const look = () => {
    const said = covered();
    const now = ahead ?? said;
    const drawer = document.activeElement?.closest("[data-drawer]") ?? null;
    const lay = () => {
      if (now === 0) root.removeAttribute("data-keyboard");
      else root.dataset.keyboard = drawer ? "drawer" : "win";
      root.style.setProperty("--whole", `${whole}px`);
      root.style.setProperty("--covered", `${now}px`);
      root.style.setProperty("--seen-top", `${view.offsetTop}px`);
      root.style.setProperty("--seen-height", `${ahead === null && said === 0 ? view.height : whole - now}px`);
    };
    const moves = now !== laid && !drawer;
    laid = now;
    if (moves) rise(lay);
    else lay();
    // Nothing is under the keyboard for the browser to go and show: what it moved goes back.
    if ((now === 0 || drawer) && window.scrollY > 0) window.scrollTo(0, 0);
  };
  const settle = () => {
    ahead = null;
    const said = covered();
    const field = document.activeElement?.matches(WRITTEN);
    // One that did not come, with keys of its own on the table, is not waited for the next time.
    if (said > 0) localStorage.setItem(kept(), String(said));
    else if (field) localStorage.removeItem(kept());
    look();
  };
  const expect = (high: number) => {
    ahead = high;
    clearTimeout(waiting);
    waiting = window.setTimeout(settle, SETTLED);
    look();
  };

  addEventListener("touchend", () => (touched = performance.now()), { capture: true, passive: true });
  addEventListener("focusin", ({ target }) => {
    if (!(target as Element).matches(WRITTEN)) return;
    const last = Number(localStorage.getItem(kept()));
    if (root.dataset.keyboard) look();
    else if (last > 0 && performance.now() - touched < BY_HAND) expect(last);
  });
  addEventListener("focusout", ({ relatedTarget }) => {
    if (root.dataset.keyboard && !(relatedTarget as Element | null)?.matches(WRITTEN)) expect(0);
  });
  const change = () => {
    look();
    if (ahead === null && covered() > 0) {
      clearTimeout(waiting);
      waiting = window.setTimeout(settle, SETTLED);
    }
  };
  view.addEventListener("resize", change);
  view.addEventListener("scroll", look);
  addEventListener("resize", change);
  look();
}
