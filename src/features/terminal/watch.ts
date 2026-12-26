import type { IDisposable, IMarker, Terminal } from "@xterm/xterm";
import { cleanTitle, pathInTitle, folderName, folderSaid, movesFolder, onlyLeaves, programIn } from "../../lib/terminalText";

type Heard = {
  /** What the tab says. */
  title: (title: string) => void;
  /** The folder the shell is in now, when it said it whole. */
  folder: (path: string) => void;
  /** What it is at can't be told from here: its machine can say (`found`). */
  ask: () => void;
  /** What runs, by its name. `used`: something was run. */
  runs: (program: string | null) => void;
  /** A program that says how far it is, is not done. */
  working: (working: boolean) => void;
  /** The last thing asked of the shell is to end. */
  leaving: (leaves: boolean) => void;
};

/** A program that ends sooner than this does not rename its tab. */
const BRIEF = 400;
/** Nobody writes a line for the shell further ahead than this: it was for the program that ran. */
const AHEAD = 5000;

/** A line on its way to the shell: where it starts on the screen, if the shell waited for it, and what was typed, if it was only letters. */
type Line = { marker: IMarker | null; from: number; typed: string | null };

/** The keys as a line, while they only write at its end. */
// eslint-disable-next-line no-control-regex
const withKeys = (line: string | null, keys: string) => (line === null || /[\x00-\x1f]/.test(keys) ? null : keys === "\x7f" ? line.slice(0, -1) : line + keys);

/**
 * Learns what a terminal is at from what goes through it: no machine says it. A shell that waits for a line asks for pasted text to be
 * marked, and stops asking while it runs one (bash 5, zsh and fish do); a program that asks for that too asks for more, as the mouse or
 * the focus. The line is read off the screen, from where the first key found the cursor, once the shell takes it; one that was written ahead of the
 * shell, off the keys.
 */
export class Watch {
  private line: Line | null = null;
  /** Sent, and the shell has yet to take them: the last of one may not be on the screen. */
  private sent: Line[] = [];
  /** `long`: for long enough to be what the tab says. */
  private running: { program: string | null; line: string | null; since: number; long: boolean } | null = null;
  private said: { title: string; at: number } | null = null;
  private folderAt = 0;
  /** What goes by was printed before this window looked: it says how things were, not how they are. */
  private past = false;
  /** The shell has asked for a line, and none was sent since: what is typed shows on the screen, and is no password. */
  private open = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  kitty: number[] = [];
  private readonly offs: IDisposable[];

  constructor(
    private readonly term: Terminal,
    private folder: string,
    private readonly home: () => string | null,
    private readonly heard: Heard,
  ) {
    const { parser } = term;
    const first = (params: (number | number[])[]) => (typeof params[0] === "number" ? params[0] : 0);
    // None of them takes the sequence: the terminal does with it what it does.
    this.offs = [
      parser.registerCsiHandler({ prefix: "?", final: "l" }, (params) => {
        if (!params.includes(2004)) return false;
        this.open = false;
        this.stopped();
        return false;
      }),
      parser.registerCsiHandler({ prefix: "?", final: "h" }, (params) => ((this.open ||= params.includes(2004)), false)),
      parser.registerCsiHandler({ prefix: ">", final: "u" }, (params) => (this.kitty.push(first(params)), false)),
      parser.registerCsiHandler({ prefix: "<", final: "u" }, (params) => (this.kitty.splice(-Math.max(1, first(params))), false)),
      parser.registerCsiHandler({ prefix: "=", final: "u" }, (params) => (this.kitty.splice(-1, 1, first(params)), false)),
      parser.registerOscHandler(7, (data) => {
        const path = folderSaid(data);
        if (path && !this.running && !this.past) this.isIn(path);
        return true;
      }),
      parser.registerOscHandler(9, (data) => {
        const state = /^4;(\d)/.exec(data)?.[1];
        if (state && !this.past) heard.working(state !== "0");
        return true;
      }),
      term.onTitleChange((title) => {
        if (this.past) return;
        this.said = { title: cleanTitle(title), at: performance.now() };
        const path = pathInTitle(this.said.title);
        const home = this.home();
        if (path && !this.running) this.isIn(path.startsWith("~") && home ? home + path.slice(1) : path);
        this.tell();
      }),
      term.onWriteParsed(() => this.parsed()),
    ];
  }

  get flags(): number {
    return this.kitty.at(-1) ?? 0;
  }

  /** Goes over what was, and then on from there. `title`: what its tab said, which is what runs if something does. */
  goOver() {
    this.past = true;
  }
  goOn(title: string) {
    if (!this.past) return;
    this.past = false;
    if (this.waits) this.tell();
    else this.running = { program: title || null, line: "", since: performance.now(), long: true };
  }

  /** What is typed now can be said again. A program that reads a password shows nothing of it, and no terminal says that it does. */
  get shows(): boolean {
    return this.open && this.waits;
  }

  /** The shell waits for a line. */
  private get waits(): boolean {
    const { modes, buffer } = this.term;
    return modes.bracketedPasteMode && buffer.active.type === "normal" && !modes.sendFocusMode && modes.mouseTrackingMode === "none" && this.flags === 0;
  }

  private isIn(path: string) {
    this.folderAt = performance.now();
    if (path === this.folder) return;
    this.folder = path;
    if (path.startsWith("/")) this.heard.folder(path);
    this.tell();
  }

  /** The shell is up, there. It may say another place by itself. */
  startsIn(path: string) {
    this.folder = path;
    this.tell();
  }

  /** Its machine said what it is at. */
  found({ program, folder }: { program: string | null; folder: string | null }) {
    if (this.running) this.running.program ??= program;
    if (folder) this.isIn(folder);
    this.tell();
  }

  typed(text: string) {
    const isAsked = this.shows;
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1a\x1c-\x1f]/.test(text)) this.open = false;
    // The shell throws the line away, and waits for another below.
    if (text === "\x03" && !this.running) {
      this.line?.marker?.dispose();
      this.line = null;
      return;
    }
    const [keys, ...more] = text.split("\r");
    this.line ??= isAsked && !this.running && this.sent.length === 0 ? { marker: this.term.registerMarker(0) ?? null, from: this.term.buffer.active.cursorX, typed: "" } : { marker: null, from: 0, typed: "" };
    if (text === "\x04" && this.line.typed === "") this.heard.leaving(true);
    this.line.typed = withKeys(this.line.typed, keys!);
    if (more.length === 0) return;
    this.sent.push(this.line);
    this.line = null;
  }

  /** The shell waits no more: what it was sent is whole on the screen, and runs. */
  private stopped() {
    const sent = this.sent.shift();
    if (!sent) return;
    const line = sent.marker ? this.read(sent) : (sent.typed?.trim() ?? null);
    sent.marker?.dispose();
    this.heard.leaving(line !== null && onlyLeaves(line));
    if (line === "") return;
    const running = { program: line && programIn(line), line, since: performance.now(), long: false };
    this.running = running;
    this.heard.runs(running.program);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      running.long = true;
      if (running.program === null) this.heard.ask();
      else this.tell();
    }, BRIEF);
  }

  /** What is written after the prompt. */
  private read({ marker, from }: Line): string {
    const { active } = this.term.buffer;
    if (!marker || marker.line < 0) return "";
    let text = "";
    for (let at = marker.line; at <= active.baseY + active.cursorY; at++) {
      const row = active.getLine(at);
      if (!row || (text && !row.isWrapped)) break;
      text += row.translateToString(false, at === marker.line ? from : 0);
    }
    return text.trim();
  }

  private parsed() {
    if (!this.running || !this.waits) return;
    const { line, since, long } = this.running;
    this.running = null;
    clearTimeout(this.timer);
    this.heard.runs(null);
    this.heard.working(false);
    // What was typed meanwhile was for that program, or is for the shell: nobody can tell from here.
    if (long) this.line = null;
    if (long) this.sent = performance.now() - since > AHEAD ? [] : this.sent.map((one) => ({ ...one, typed: null }));
    if ((line === null || movesFolder(line)) && this.folderAt < since) this.heard.ask();
    this.tell();
  }

  private tell() {
    if (this.past) return;
    const folder = folderName(this.folder, this.home());
    const { said, running } = this;
    if (running) {
      if (!running.long) return;
      return this.heard.title((said && said.at > running.since && pathInTitle(said.title) === null && said.title) || running.program || folder);
    }
    // A program that fills the screen, in a shell that says nothing of what it does.
    const full = said && this.term.buffer.active.type === "alternate" && pathInTitle(said.title) === null;
    this.heard.title((full && said.title) || folder);
  }

  /** The shell is over, or another one starts. */
  reset() {
    clearTimeout(this.timer);
    this.line = this.running = this.said = null;
    this.open = false;
    this.sent = [];
    this.kitty = [];
    this.past = false;
    this.heard.runs(null);
    this.heard.working(false);
    this.tell();
  }

  close() {
    clearTimeout(this.timer);
    for (const off of this.offs) off.dispose();
  }
}
