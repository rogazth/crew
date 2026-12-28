import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Marked } from "../../../../lib/marks";
import { goesOut, openLink } from "../../../../lib/links";
import { byMouse } from "../../../../lib/media";
import { linkAt } from "./looks";

/** How long the pointer rests on a link, or the caret in it, before its card opens; and how long the pointer has to get to the card. */
const REST_MS = 400;
const LEAVE_MS = 200;

/** The link whose card is open. */
export type Near = { link: Marked; words: string; by: "pointer" | "caret" };

/** Which link the person is at. Its card is drawn by Parts.tsx. */
export class Links {
  private near: Near | null = null;
  private view: EditorView | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private held = false;
  private readonly heard = new Set<() => void>();
  readonly now = () => this.near;
  readonly hear = (change: () => void) => {
    this.heard.add(change);
    return () => this.heard.delete(change);
  };
  private set(near: Near | null) {
    clearTimeout(this.timer);
    if (near === this.near) return;
    this.near = near;
    for (const hear of this.heard) hear();
  }
  private later(ms: number, act: () => void) {
    clearTimeout(this.timer);
    this.timer = setTimeout(act, ms);
  }
  private at(place: number): Marked | undefined {
    return this.view ? linkAt(this.view.state, place) : undefined;
  }
  private open(place: number, by: Near["by"]) {
    const link = this.at(place);
    if (link && this.view) this.set({ link, words: link.kind === "link" ? this.view.state.sliceDoc(link.start, link.end) : "", by });
  }

  /** While it is held, by the pointer on it or because it is being changed, the card stays. */
  hold(held: boolean) {
    this.held = held;
    if (held) clearTimeout(this.timer);
    else if (this.near?.by === "pointer") this.later(LEAVE_MS, () => this.set(null));
  }
  readonly close = () => {
    this.held = false;
    this.set(null);
  };
  /** The keys go back to the field. */
  leave() {
    this.close();
    this.view?.focus();
  }
  /** Where the link is on screen. */
  readonly place = (): DOMRect => {
    const { view, near } = this;
    if (!view || !near) return new DOMRect();
    const [start, end] = [view.coordsAtPos(near.link.from, 1), view.coordsAtPos(near.link.to, -1)];
    if (!start || !end) return view.dom.getBoundingClientRect();
    // Over several lines, by where it starts.
    return new DOMRect(start.left, start.top, start.top === end.top ? end.right - start.left : 0, start.bottom - start.top);
  };
  /** Puts something in the place of the link, or takes it out. */
  put(insert: string) {
    const { view, near } = this;
    if (!view || !near) return;
    this.close();
    view.focus();
    view.dispatch({ changes: { from: near.link.from, to: near.link.to, insert }, selection: { anchor: near.link.from + insert.length }, userEvent: "input.link" });
  }

  extension(): Extension {
    const over = ({ target }: PointerEvent, view: EditorView) => {
      const link = (target as Element).closest?.(".write-link");
      if (link) {
        const place = view.posAtDOM(link);
        if (this.near && this.at(place)?.from === this.near.link.from) return clearTimeout(this.timer);
        this.later(REST_MS, () => this.open(place, "pointer"));
      } else if (this.near?.by !== "caret" && !this.held) this.later(LEAVE_MS, () => this.set(null));
    };
    return [
      EditorView.domEventHandlers({
        pointerover: (event, view) => void (byMouse(event) && over(event, view)),
        pointerleave: (event) => void (byMouse(event) && this.near?.by !== "caret" && !this.held && this.later(LEAVE_MS, () => this.set(null))),
        mousedown: (event, view) => {
          const link = goesOut(event) && (event.target as Element).closest(".write-link");
          const found = link && linkAt(view.state, view.posAtDOM(link));
          if (!found) return false;
          this.close();
          openLink(found.url!, event);
          return true;
        },
      }),
      EditorView.updateListener.of(({ view, docChanged, selectionSet, focusChanged }) => {
        this.view = view;
        if (docChanged) return this.close();
        if (!selectionSet && !focusChanged) return;
        const { head, empty } = view.state.selection.main;
        const link = empty && view.hasFocus ? this.at(head) : undefined;
        if (link && link.from < head && head < link.to) this.later(REST_MS, () => this.open(head, "caret"));
        else if (!this.held) this.set(null);
      }),
    ];
  }
}
