import type { WebContents } from "electron";

/** As long as Chromium takes a press to be why a page opens something. */
export const PRESS_MS = 5000;

/** Keys that are held with others, or that close and leave: none asks a page for anything. */
const NO_PRESS = new Set(["Shift", "Control", "Alt", "Meta", "Escape", "CapsLock"]);

/** What of the pointer and the keys is using a page. A pointer that goes over it is not. */
const USES = new Set(["mouseDown", "mouseWheel", "rawKeyDown", "keyDown", "char", "gestureTap", "gestureScrollBegin"]);

/**
 * When the person last pressed in a page, seen by main on its way there: the page has no say in it. A press opens one tab or window, as in
 * any browser, and what a page opens by itself is held back. An agent that uses the page has the same: one for each thing it does there.
 */
export class Presses {
  private readonly last = new WeakMap<WebContents, number>();
  private readonly used = new WeakMap<WebContents, number>();
  /** Whether what is pressed in a page now is an agent's doing: the person is kept out of it. */
  isAgents: (contents: WebContents) => boolean = () => false;

  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  watch(contents: WebContents): void {
    contents.on("input-event", (_event, { type }) => {
      if (USES.has(type) && !this.isAgents(contents)) this.used.set(contents, this.now());
      if (type === "mouseDown" || type === "gestureTap") this.last.set(contents, this.now());
    });
    contents.on("before-input-event", (_event, { type, key, isAutoRepeat }) => {
      if (type === "keyDown" && !isAutoRepeat && !NO_PRESS.has(key)) this.last.set(contents, this.now());
    });
  }

  /** An agent did something in the page that is no press of a mouse: ran a script, typed, went somewhere. */
  note(contents: WebContents): void {
    this.last.set(contents, this.now());
  }

  /** Whether it was pressed just now, and not used yet: it is used by asking. */
  take(contents: WebContents, within = PRESS_MS): boolean {
    const at = this.last.get(contents);
    this.last.delete(contents);
    return at !== undefined && this.now() - at < within;
  }

  /** When the person last did something in a page; zero for never. */
  usedAt(contents: WebContents): number {
    return this.used.get(contents) ?? 0;
  }
}

export const presses = new Presses();
