import { inkOf } from "../../kit/ink";
import { OutputReader, stretches, type Span } from "../../lib/outputText";
import type { Paper } from "../../lib/serviceOutput";

/** The lines kept; the oldest go first. */
const KEPT = 5000;
/** They are drawn and let go in blocks of this many: a whole one is not laid out again. */
const BLOCK = 100;

/** A run that starts over leaves the lines of the one before for this long, unless it writes: one that falls at once does not blink. */
const STAYS_MS = 600;

/**
 * Lines drawn without React, for a service may print thousands a second: whatever comes is drawn once a frame, as few nodes, and
 * the end stays in sight unless the person scrolled up. `data-none`: there is nothing to read.
 */
export class OutputView implements Paper {
  private reader = new OutputReader();
  private decoder = new TextDecoder();
  private pending: Uint8Array[] = [];
  private frame = 0;
  private fresh = false;
  private blocks: { at: HTMLElement; lines: number }[] = [];
  private lines = 0;
  /** The line that has not ended. */
  private open = document.createElement("div");
  private atEnd = true;
  private drawn = () => {};
  private clearing = 0;
  /** Narrower, there are more lines: the end is still the end. */
  private sized = new ResizeObserver(() => this.follow());

  constructor(private box: HTMLElement) {
    this.open.className = "whitespace-pre-wrap wrap-anywhere";
    box.replaceChildren(this.open);
    box.addEventListener("scroll", this.scrolled, { passive: true });
    this.sized.observe(box);
  }

  close() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.clearing);
    this.sized.disconnect();
    this.box.removeEventListener("scroll", this.scrolled);
  }

  clear() {
    this.pending = [];
    this.fresh = true;
    clearTimeout(this.clearing);
    this.clearing = window.setTimeout(() => this.plan(), this.lines > 0 ? STAYS_MS : 0);
  }

  write(bytes: Uint8Array) {
    this.pending.push(bytes);
    this.plan();
  }

  onDrawn(drawn: () => void) {
    this.drawn = drawn;
  }

  private scrolled = () => {
    const { scrollHeight, scrollTop, clientHeight } = this.box;
    this.atEnd = scrollHeight - scrollTop - clientHeight < 4;
  };

  private plan() {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw() {
    if (this.fresh) this.empty();
    const text = this.pending.map((bytes) => this.decoder.decode(bytes, { stream: true })).join("");
    this.pending = [];
    const { lines, open } = this.reader.read(text);
    // More than there is room for, in one frame: only the end would be left.
    if (lines.length >= KEPT) this.empty(false);
    this.add(lines.slice(-KEPT));
    this.open.replaceChildren(...nodesOf([open]));
    this.box.toggleAttribute("data-none", this.lines === 0 && open.length === 0);
    this.follow();
    this.drawn();
  }

  private follow() {
    if (this.atEnd) this.box.scrollTop = this.box.scrollHeight;
  }

  private empty(over = true) {
    this.fresh = false;
    if (over) {
      this.reader = new OutputReader();
      this.decoder = new TextDecoder();
    }
    for (const block of this.blocks) block.at.remove();
    this.blocks = [];
    this.lines = 0;
  }

  private add(lines: Span[][]) {
    for (let from = 0; from < lines.length; ) {
      let last = this.blocks.at(-1);
      if (!last || last.lines === BLOCK) {
        last = { at: document.createElement("div"), lines: 0 };
        last.at.className = "whitespace-pre-wrap wrap-anywhere";
        this.open.before(last.at);
        this.blocks.push(last);
      }
      const some = lines.slice(from, from + BLOCK - last.lines);
      last.at.append(...nodesOf(some, "\n"));
      last.lines += some.length;
      this.lines += some.length;
      from += some.length;
    }
    while (this.lines > KEPT) {
      const first = this.blocks.shift()!;
      first.at.remove();
      this.lines -= first.lines;
    }
  }
}

const nodesOf = (lines: Span[][], end = ""): Node[] =>
  stretches(lines, end).map((span) => {
    const look = inkOf(span);
    return look ? Object.assign(document.createElement("span"), { className: look, textContent: span.text }) : document.createTextNode(span.text);
  });
