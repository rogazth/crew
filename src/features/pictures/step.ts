import { matches, PHONE } from "../../lib/media";

/**
 * On a phone the viewer is a step of the browser's history, as each thing over a screen is (shell/phone/ways.ts): the way back closes it, and what is under
 * it stays. The step is a copy of the one it is over, so coming back to that changes nothing. `leave` is told whether the phone already showed it go.
 */
export function stepOver(leave: (shown: boolean) => void): () => void {
  if (!matches(PHONE)) return () => {};
  let on = false;
  const back = (event: PopStateEvent) => {
    on = false;
    leave(event.hasUAVisualTransition);
  };
  const timer = setTimeout(() => {
    on = true;
    window.history.pushState(window.history.state, "");
    window.addEventListener("popstate", back);
  });
  return () => {
    clearTimeout(timer);
    window.removeEventListener("popstate", back);
    if (on) window.history.back();
  };
}
