import type { DialogAnswer, DialogKind } from "../../src/lib/browser/bridge";

/**
 * Installed in the page's own world, before its scripts run: `alert`, `confirm` and `prompt` are asked over the page,
 * in Crew's own card, and not in a window of the system's over all of it. The page waits as it always does: `ask` does
 * not come back until the person answers.
 *
 * A frame from somewhere else keeps Chromium's, which knows whether it may ask at all.
 *
 * The preload hands this function to `executeInMainWorld`, which copies its source into the page. It must not close
 * over imports: only its arguments and globals arrive there.
 */
export function askOverPage(ask: (type: DialogKind, text: string, value: string) => DialogAnswer | null): void {
  try {
    if (window !== window.top && !window.top?.document) return;
    // So does one that is not let ask, itself or by a frame it is in: Chromium answers for it, with nothing shown.
    for (let at: Window = window; at !== at.top; at = at.parent) {
      const box = (at.frameElement as HTMLIFrameElement | null)?.getAttribute("sandbox");
      if (box != null && !/(?:^|\s)allow-modals(?:\s|$)/i.test(box)) return;
    }
  } catch {
    return;
  }
  const own = { alert: window.alert, confirm: window.confirm, prompt: window.prompt };
  const words = (given: IArguments, at: number) => (given.length > at && given[at] !== undefined ? String(given[at]) : "");
  const replace = (type: DialogKind, answered: (answer: { ok: boolean; value: string }) => unknown) => {
    const native = own[type] as (...given: unknown[]) => unknown;
    const asked = {
      // A method and not an arrow: its name and how it is called are what a page would find.
      [type](this: unknown) {
        // eslint-disable-next-line prefer-rest-params
        const given = arguments;
        const answer = ask(type, words(given, 0), words(given, 1));
        if (!answer || "native" in answer) return native.apply(window, [...given]);
        return answered(answer);
      },
    }[type]!;
    Object.defineProperty(window, type, { configurable: true, enumerable: true, writable: true, value: asked });
  };
  replace("alert", () => undefined);
  replace("confirm", (answer) => answer.ok);
  replace("prompt", (answer) => (answer.ok ? answer.value : null));
}
