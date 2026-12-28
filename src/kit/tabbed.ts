/**
 * Marks what scrolls and was reached with Tab (`data-tabbed`), for its ring. The browser's own `:focus-visible` also comes on when it was pressed
 * with the mouse and then any key is, and a box round what one is only reading says nothing.
 */
export function startTabbed() {
  let tab = false;
  addEventListener("keydown", ({ key }) => {
    tab = key === "Tab";
    // The focus moves before anything else runs.
    if (tab) setTimeout(() => (tab = false));
  }, true);
  addEventListener("focusin", ({ target }) => tab && target instanceof HTMLElement && target.getAttribute("tabindex") === "0" && target.setAttribute("data-tabbed", ""));
  addEventListener("focusout", ({ target }) => target instanceof Element && target.removeAttribute("data-tabbed"));
}
