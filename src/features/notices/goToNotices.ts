/** The focus goes to the newest, and once there is none left, back where it was: Base UI has that on F6. */
export function goToNotices() {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "F6" }));
  // From a page of the browser, which has a focus of its own. Before, it would not be known where to go back to.
  window.focus();
  document.querySelector<HTMLElement>(".notice:not([inert], [data-ending-style])")?.focus({ preventScroll: true });
}
