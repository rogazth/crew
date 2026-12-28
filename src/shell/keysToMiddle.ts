import { controlsOf, pageInUse } from "../state/browserControls";
import { fieldSeen } from "../state/fieldFocus";
import { onRightEmptied } from "../state/tabs";

/** Where the keys are lost with the right side: in it, in its page or the menu that closed its tab, or nowhere. */
const LOST = ".win-panel, .pg[data-side=right], [role=menu]";

function toMiddle() {
  const at = document.activeElement;
  if (at && at !== document.body && !at.closest(LOST)) return;
  const page = document.querySelector<HTMLElement>(".win-main [role=tabpanel]");
  if (!page) return;
  const field = fieldSeen((element) => page.contains(element));
  if (field && page.contains(field.element)) return field.focus();
  const web = controlsOf(pageInUse() ?? "");
  if (web) return web.focus();
  (page.querySelector<HTMLElement>(".xterm-helper-textarea") ?? page).focus({ preventScroll: true });
}

// Once the tab, and the menu if there was one, are gone.
onRightEmptied(() => setTimeout(toMiddle));
