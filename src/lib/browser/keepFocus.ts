/** A page takes the keys some time after it was pressed in: it is looked for at these. */
const LOOKS_MS = [0, 50, 150, 400, 800, 1200];
/** What the person does with the pointer, or these keys, moves the keys within this. */
const THEIRS_MS = 250;
const LEAVE = new Set(["Tab", "Escape"]);

/**
 * An agent's press reaches its page as a real one, and a real press gives the page the window's keyboard: the person writing somewhere would lose it to
 * a tab they may not even be looking at. While `kept` says so of a page, whatever keys it takes go back to where the person had them. The answer looks
 * for it now, and for a while after an agent's press (`watch`): it is not always heard as a focus on the page.
 */
export function keepFocus(kept: (page: HTMLElement) => boolean): { look: () => void; watch: () => void } {
  let theirs: Element | null = document.activeElement;
  let until = 0;
  let moved = 0;
  const back = () => {
    if (theirs instanceof HTMLElement && theirs.isConnected) theirs.focus({ preventScroll: true });
  };
  const look = () => {
    const at = document.activeElement;
    if (!(at instanceof HTMLElement) || at === document.body) {
      if (performance.now() > until) theirs = null;
    } else if (at.tagName !== "WEBVIEW") theirs = at;
    else if (kept(at)) {
      at.blur();
      window.focus();
      back();
    }
  };
  const acted = () => (moved = performance.now());
  document.addEventListener("pointerdown", acted, true);
  document.addEventListener("keydown", ({ key }) => LEAVE.has(key) && acted(), true);
  document.addEventListener("focusin", look, true);
  const left = ({ target, relatedTarget }: FocusEvent) => {
    const now = performance.now();
    // It goes to nothing, and nobody here did it: the page is about to have it. Back at once, so not a letter is lost.
    if (now < until && now - moved > THEIRS_MS && !relatedTarget && target === theirs) queueMicrotask(back);
    // What has the keys next is known once this is over.
    else setTimeout(look, 0);
  };
  document.addEventListener("focusout", left, true);
  return {
    look,
    watch: () => {
      until = performance.now() + LOOKS_MS.at(-1)!;
      for (const ms of LOOKS_MS) setTimeout(look, ms);
    },
  };
}
