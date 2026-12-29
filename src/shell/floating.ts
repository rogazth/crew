/** What is open over the window: a menu, a card or a dialog. One on its way out is not. */
const OPEN = ":is(.floats, [role=dialog])[data-open], .sheet";

/**
 * Says on the page's root whether something is open over the window, `data-floating`, for its head not to drag it meanwhile (shell.css). It all opens
 * beside `root`, so only what comes there is looked at. The CSS could ask it by itself with `:has()`, but then each thing that is put anywhere in the
 * page, as a chat that opens, has the browser look through the page for it.
 */
export function startFloating(root: HTMLElement) {
  const beside = () => [...document.body.children].filter((one) => one !== root);
  const say = () => document.documentElement.toggleAttribute("data-floating", beside().some((one) => one.querySelector(OPEN)));
  const inside = new MutationObserver(say);
  new MutationObserver(() => {
    inside.disconnect();
    for (const one of beside()) inside.observe(one, { subtree: true, childList: true, attributeFilter: ["data-open"] });
    say();
  }).observe(document.body, { childList: true });
}
