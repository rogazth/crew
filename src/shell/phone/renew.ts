import { PHONE_RELEASE } from "../../lib/phoneHost";
import { isBusy } from "../../state/drafts";

const EVERY_MS = 30_000;
/** Nobody has touched it for this long. */
const STILL_MS = 15_000;
/** As far from the end of a chat, or from the top of a page, as it can be and lose nothing by starting there. */
const NEAR = 40;

/** What is open over the window, or half answered, would be gone. */
const OPEN = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .ask [aria-checked="true"]';
const FIELDS = "input:not([type=checkbox], [type=radio]), textarea";

const seen = (element: Element) => element.checkVisibility({ visibilityProperty: true });

/** Whether the page can be loaded again now with nothing lost: what is written to a chat is kept, and where the window is. */
export function isStill(): boolean {
  const at = document.activeElement;
  if (isBusy() || (at instanceof HTMLElement && at.matches("input, textarea, [contenteditable=true]"))) return false;
  if ([...document.querySelectorAll(OPEN)].some(seen)) return false;
  if ([...document.querySelectorAll<HTMLInputElement>(FIELDS)].some((field) => field.value !== field.defaultValue && seen(field))) return false;
  return [...document.querySelectorAll<HTMLElement>("[data-fade]")].filter(seen).every((view) => {
    const { scrollTop, scrollHeight, clientHeight } = view;
    return scrollTop < NEAR || scrollHeight - clientHeight - scrollTop < NEAR;
  });
}

/** The page published last takes the place of this one by itself, once the person is not in the middle of anything. */
export function startRenewing() {
  let newer = false;
  let touched = Date.now();
  const move = () => {
    if (newer && document.visibilityState === "visible" && isStill()) window.location.reload();
  };
  const ask = async () => {
    if (document.visibilityState !== "visible") return;
    // Its host may be starting again, or the phone have no network.
    const said = await fetch("/__crew/release").then((response) => (response.ok ? (response.json() as Promise<{ name: string | null }>) : null)).catch(() => null);
    if (said?.name) newer = said.name !== PHONE_RELEASE;
  };
  for (const touch of ["pointerdown", "keydown", "scroll"]) window.addEventListener(touch, () => (touched = Date.now()), { capture: true, passive: true });
  // Back in it, before anything is touched.
  document.addEventListener("visibilitychange", () => void ask().then(move));
  setInterval(() => void ask().then(() => Date.now() - touched > STILL_MS && move()), EVERY_MS);
}
