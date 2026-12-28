import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type IUnicodeVersionProvider } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { Carried } from "../../lib/carry";
import { linkOf } from "../../lib/client/registry";
import { crewHost } from "../../lib/host";
import { keyboardLayout, watchKeyboardLayout } from "../../lib/keyboardLayout";
import { meaningOf, type Layout } from "../../lib/terminalKeys";
import { modesOf, startOver, type Grid } from "../../lib/terminalModes";
import { LEAST_CONTRAST } from "../../lib/terminalPalette";
import { lookAt, PID_OSC } from "../../lib/terminalShell";
import { canType, cleanTitle, clipboardWrite, linesIn, pasteable, pathsToType, withoutHidden } from "../../lib/terminalText";
import { isAnswer, typed, type Unsent } from "../../lib/terminalTyped";
import { JoinedEmoji } from "../../lib/terminalUnicode";
import { openPage } from "../../state/links";
import { homeOn, machineName } from "../../state/machines";
import { TerminalRun } from "../../state/terminalRuns";
import { atWorkIn, keepTerminal, keptOf, onTerminalClosed, placeOf, setAloud, setAtWork, setLeaving, stageOf, terminalFor, useStages, useTerminals } from "../../state/terminals";
import { lookForLeft } from "../../state/terminalsLeft";
import { useTerminalTabs } from "../../state/terminalTabs";
import { bringFiles } from "./bring";
import { isCalm, isDark, onLook } from "../../lib/windowLook";
import { lookOf } from "./look";
import { forgetSaid, say, saidOf } from "./said";
import { Watch } from "./watch";
import { drawsFast } from "./webgl";

const IS_MAC = /Mac/.test(navigator.platform);
/** A side that is dragged, or slides, has stopped when it keeps its size for this long: then the program hears of it, once. */
const SETTLED = 90;
/** A shell that is there says what it had in far less. */
const PATIENCE = 500;
const COPIED = 2400;
/** To read a line and look at what is on the screen. */
const READ = 4000;
/** A shell that waits this long has done what was asked of it. */
const QUIET = 1000;
/** From here on, asking a machine takes long enough to be felt. */
const FAR = 80;
const HISTORY = 5000;

watchKeyboardLayout();
const layout: Layout = { get: (code) => keyboardLayout()?.[code] };

Terminal.strings.promptLabel = "Terminal input";

/** Unicode 11's widths, which its addon only hands to a terminal. */
function widths(): IUnicodeVersionProvider {
  let made: IUnicodeVersionProvider | undefined;
  new Unicode11Addon().activate({ unicode: { register: (one: IUnicodeVersionProvider) => (made = one) } } as unknown as Terminal);
  return new JoinedEmoji(made!);
}

/** What xterm draws with, which it does not lend: with it a terminal that comes back is drawn before the window shows it, not a frame or two after. */
type Inside = { _core?: { _renderService?: { _handleIntersectionChange?: (entry: object) => void; refreshRows?: (from: number, to: number, now: boolean) => void } } };

/** One terminal's screen. It outlives its page: it is put in the page of its tab while that is open, with all it had. */
export class TerminalView {
  readonly term: Terminal;
  private readonly box = document.createElement("div");
  private readonly fitter = new FitAddon();
  private readonly search = new SearchAddon();
  private readonly watch: Watch;
  private readonly run: TerminalRun;
  private readonly offs: (() => void)[] = [];
  private webgl: WebglAddon | null = null;
  private slot: HTMLElement | null = null;
  private seen = false;
  /** What is written now was printed before this window looked. */
  private old = false;
  private copied: ReturnType<typeof setTimeout> | undefined;
  private reading: ReturnType<typeof setTimeout> | undefined;
  private settling: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly id: string,
    workspaceId: string,
  ) {
    const isNew = !keptOf(id);
    const kept = terminalFor(workspaceId, id);
    if (isNew) void lookForLeft(id);
    this.box.className = "terminal-box";
    this.term = new Terminal({
      ...kept.grid,
      allowProposedApi: true,
      cursorStyle: "bar",
      cursorBlink: !isCalm(),
      cursorInactiveStyle: "outline",
      fontSize: 12.5,
      lineHeight: 1.3,
      fontWeightBold: 600,
      scrollback: HISTORY,
      macOptionClickForcesSelection: true,
      minimumContrastRatio: LEAST_CONTRAST,
      rescaleOverlappingGlyphs: true,
      screenReaderMode: useTerminals.getState().aloud,
      vtExtensions: { kittyKeyboard: true },
      linkHandler: { activate: this.follow, hover: (_, url) => this.point(url), leave: () => this.point(null) },
    });
    const { term } = this;
    term.loadAddon(this.fitter);
    term.loadAddon(this.search);
    term.loadAddon(new WebLinksAddon(this.follow, { hover: (_, url) => this.point(url), leave: () => this.point(null) }));
    term.unicode.register(widths());
    term.unicode.activeVersion = "11-joined";
    term.attachCustomKeyEventHandler((event) => this.press(event));
    term.onData((text) => this.typed(text));
    // Where the pointer is, for a program that asks in the old way.
    term.onBinary((text) => this.old || this.run.type({ bytes: Uint8Array.from(text, (char) => char.charCodeAt(0)), words: null, own: false }));
    term.parser.registerOscHandler(52, (data) => (this.copy(data), true));
    term.parser.registerOscHandler(PID_OSC, (data) => {
      const pid = Number(data);
      // The shell says it before anything runs in it. A program that says it later is not believed.
      if (Number.isSafeInteger(pid) && pid > 1 && keptOf(id)?.pid === null) keepTerminal(id, { pid });
      return true;
    });
    this.search.onDidChangeResults(({ resultIndex, resultCount }) => {
      const { find } = saidOf(id);
      if (find) say(id, { find: { ...find, found: { at: resultIndex + 1, count: resultCount } } });
    });
    this.watch = new Watch(term, kept.folder, () => homeOn(kept.envId), {
      title: (title) => {
        keepTerminal(id, { title });
        if (useTerminalTabs.getState().titles[id] !== title) useTerminalTabs.setState(({ titles }) => ({ titles: { ...titles, [id]: title } }));
      },
      folder: (folder) => keepTerminal(id, { folder }),
      ask: () => this.askMachine(),
      runs: (program) => {
        setAtWork(id, { used: true, program });
        this.askAhead(program === null);
      },
      working: (now) =>
        useTerminalTabs.setState((tabs) => {
          if (now === Boolean(tabs.working[id])) return tabs;
          const working = { ...tabs.working };
          if (now) working[id] = true;
          else delete working[id];
          return { working };
        }),
      leaving: (leaves) => setLeaving(id, leaves),
    });
    if (kept.up) this.watch.goOver();
    else setAtWork(id, { used: false, program: null });

    this.box.addEventListener("paste", this.pasted, true);
    this.offs.push(
      () => this.watch.close(),
      onLook(() => this.dress()),
      useStages.subscribe((now, before) => {
        const is = now[id]?.is;
        if (is === "up" && before[id]?.is !== is) this.watch.startsIn(keptOf(id)?.folder ?? "");
        if (is !== before[id]?.is && (is === "ended" || is === "gone")) this.over();
      }),
      useTerminals.subscribe(({ aloud }) => {
        if (term.options.screenReaderMode !== aloud) term.options.screenReaderMode = aloud;
      }),
    );
    this.run = new TerminalRun(id, workspaceId, {
      write: (bytes, old, done) => {
        this.old = old;
        term.write(bytes, done);
      },
      caughtUp: () => {
        this.old = false;
        this.watch.goOn(keptOf(id)?.title ?? "");
        this.reveal();
        this.askAhead(this.watch.shows);
      },
      cut: (modes) => term.write(`\x18${modes}`),
      startOver: () => this.startOver(),
      unsent: (what) => this.unsent(what),
    }, { grid: kept.grid, dark: isDark() });
  }

  /** Puts it in a page. The answer takes it out. */
  show(slot: HTMLElement): () => void {
    this.slot = slot;
    slot.append(this.box);
    const first = this.term.element === undefined;
    if (first) {
      this.term.options.fontFamily = getComputedStyle(slot).fontFamily;
      this.term.open(this.box);
    }
    this.dress();
    this.turn(true);
    if (first) this.start();
    else this.fit();
    this.drawNow();

    let timer: ReturnType<typeof setTimeout> | undefined;
    const sized = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => this.fit(), SETTLED);
    });
    sized.observe(slot);
    // A side that is closed keeps its page, past the window's edge.
    const seen = new IntersectionObserver((entries) => this.turn(entries.at(-1)!.isIntersecting));
    seen.observe(slot);
    return () => {
      clearTimeout(timer);
      sized.disconnect();
      seen.disconnect();
      if (this.slot !== slot) return;
      this.slot = null;
      this.turn(false);
      this.point(null);
      this.box.remove();
      this.keepModes();
    };
  }

  /** What it had shows whole, not as it comes: so it waits, in the size it was printed for. */
  private start() {
    const kept = keptOf(this.id);
    if (kept?.up) {
      this.box.style.opacity = "0";
      setTimeout(() => this.reveal(), PATIENCE);
    } else this.fit();
    void this.run.open();
  }

  private reveal() {
    if (this.box.style.opacity === "") return;
    this.fit();
    this.drawNow();
    this.box.style.opacity = "";
  }

  /** Whether it is on screen: only then is it drawn, and with the graphics card, which lends itself to a few at a time. */
  private turn(seen: boolean) {
    if (this.seen === seen) return;
    this.seen = seen;
    this.run.show(seen);
    if (!seen) {
      this.webgl?.dispose();
      this.webgl = null;
      return;
    }
    if (this.webgl || !drawsFast()) return;
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        webgl.dispose();
        if (this.webgl === webgl) this.webgl = null;
      });
      this.term.loadAddon(webgl);
      this.webgl = webgl;
    } catch {
      // It draws without it.
    }
  }

  private drawNow() {
    const inside = (this.term as Inside)._core?._renderService;
    inside?._handleIntersectionChange?.({ isIntersecting: true, intersectionRatio: 1 });
    inside?.refreshRows?.(0, this.term.rows - 1, true);
  }

  private dress() {
    if (!this.slot) return;
    const { theme } = lookOf(this.slot);
    const { options } = this.term;
    if (JSON.stringify(options.theme) !== JSON.stringify(theme)) options.theme = theme;
    options.cursorBlink = !isCalm();
  }

  private fit() {
    if (!this.slot || this.slot.clientWidth < 40 || this.slot.clientHeight < 40) return;
    const to = this.fitter.proposeDimensions();
    if (!to || !Number.isFinite(to.cols) || !Number.isFinite(to.rows)) return;
    const grid: Grid = { cols: to.cols, rows: to.rows };
    if (grid.cols !== this.term.cols || grid.rows !== this.term.rows) this.term.resize(grid.cols, grid.rows);
    this.run.resize({ grid, dark: isDark() });
  }

  /** The modes it has are said to a window that opens again. */
  keepModes() {
    if (keptOf(this.id)?.up) keepTerminal(this.id, { modes: modesOf(this.term, this.watch.flags) });
  }

  private startOver() {
    say(this.id, { unsent: null });
    this.term.write(startOver(this.term.buffer.active.type === "alternate"));
    if (this.term.buffer.normal.cursorX > 0) this.term.write("\r\n");
    this.watch.reset();
    setAtWork(this.id, { used: false, program: null });
  }

  /** Its shell is over. What is said of it lies on the last rows: what was printed there goes up. */
  private over() {
    const { active } = this.term.buffer;
    this.watch.reset();
    if (this.term.rows - active.cursorY < 4) this.term.write("\r\n".repeat(3));
  }

  /** Another shell in it, when the last one is over. */
  again() {
    void this.run.again();
    this.term.focus();
  }

  private typed(text: string) {
    // The programs that asked before this window looked have their answer.
    if (this.old && isAnswer(text)) return;
    const is = stageOf(this.id)?.is;
    if (is === "ended" || is === "gone" || is === "failed") {
      if (text === "\r") this.again();
      return;
    }
    // eslint-disable-next-line no-control-regex
    if (text.includes("\r") || (atWorkIn(this.id).idle && /[\x00-\x1f]/.test(text))) setAtWork(this.id, { used: true, program: null });
    const piece = typed(text, this.watch.shows);
    this.watch.typed(text);
    const { unsent } = saidOf(this.id);
    this.run.type(piece);
    // This key went.
    if (piece.own && unsent && saidOf(this.id).unsent === unsent) this.readUnsent();
  }

  private unsent(unsent: Unsent) {
    clearTimeout(this.reading);
    this.reading = undefined;
    say(this.id, { unsent });
  }

  /** Whoever goes on has seen it, and may still be reading it. */
  private readUnsent() {
    this.reading ??= setTimeout(() => {
      this.reading = undefined;
      say(this.id, { unsent: null });
    }, READ);
  }

  private press(event: KeyboardEvent): boolean {
    const meaning = meaningOf(event, { isMac: IS_MAC, kitty: this.watch.flags > 0, layout });
    if (meaning.does === "program") return true;
    if (meaning.does === "window") return false;
    event.preventDefault();
    event.stopPropagation();
    if (meaning.does === "type") this.term.input(meaning.text);
    else if (meaning.does === "scroll") this.term.scrollLines(meaning.to === "top" ? -HISTORY : HISTORY);
    else this.act(meaning.does);
    return false;
  }

  act(what: "copy" | "paste" | "all" | "clear" | "find" | "leave") {
    if (what === "copy") return this.copySelected();
    if (what === "all") return this.term.selectAll();
    if (what === "clear") return this.term.clear();
    if (what === "find") return this.find();
    if (what === "leave") return this.leave();
    void navigator.clipboard.read().then((items) => this.pasteItems(items), () => {});
  }

  private copySelected() {
    const text = this.term.getSelection();
    if (text) void navigator.clipboard.writeText(text).catch(() => {});
  }

  /** Out of it with the keys, which it takes all the others of: to its tab. */
  private leave() {
    this.slot?.closest("[role=tabpanel]")?.parentElement?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus();
  }

  private async pasteItems(items: ClipboardItems) {
    for (const item of items) {
      if (item.types.includes("text/plain")) return this.pasteText(await (await item.getType("text/plain")).text());
      const image = item.types.find((type) => type.startsWith("image/"));
      if (image) return this.bring([new File([await item.getType(image)], "image.png", { type: image })]);
    }
  }

  private pasted = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const text = event.clipboardData?.getData("text/plain");
    if (text) this.pasteText(text);
    else void this.bring([...(event.clipboardData?.files ?? [])]);
  };

  /** Several lines wait for a yes where each would run as it lands: a program that takes pasted text as one thing marks it. */
  private pasteText(text: string) {
    const clean = pasteable(text);
    if (withoutHidden(clean) !== clean) say(this.id, { paste: { text: clean, lines: linesIn(clean), hidden: true } });
    else this.pasteLines(clean);
  }

  pasteLines(text: string) {
    if (this.term.modes.bracketedPasteMode) return this.pasteNow(text);
    const lines = linesIn(text);
    if (lines > 1) say(this.id, { paste: { text, lines, hidden: false } });
    // Its Enter would run it before it is read.
    else this.pasteNow(text.replace(/(?:\r\n|\r|\n)$/, ""));
  }

  pasteNow(text: string) {
    say(this.id, { paste: null });
    this.term.paste(text);
    this.term.focus();
  }

  /** Why what is carried can't be let go here: a folder stays on its machine. */
  cantTake(things: readonly Carried[]): string | null {
    const far = things.find(({ folder, envId }) => folder && envId !== keptOf(this.id)?.envId);
    return far ? `Folders can’t leave ${machineName(far.envId)}` : null;
  }

  /** Files that were let go over it, or pasted: their paths on its machine are typed. `folders`: those among them that are one. */
  async bring(files: readonly (File | Carried)[], folders: readonly File[] = []) {
    const kept = keptOf(this.id);
    if (files.length === 0 || !kept) return;
    const paths = await bringFiles(this.id, files, folders, kept.envId);
    const [bad] = paths?.filter((path) => !canType(path)) ?? [];
    if (bad) say(this.id, { problem: `${cleanTitle(bad.split("/").at(-1)!)} has characters in its name that a terminal acts on. Rename it first` });
    else if (paths) this.term.paste(pathsToType(paths));
    this.term.focus();
  }

  /** A program writes the clipboard, as tmux with what was selected in it. Only in sight of the person, who is told. It is never read. */
  private copy(data: string) {
    const text = clipboardWrite(data);
    if (!text || this.old || !this.seen || !document.hasFocus()) return;
    void navigator.clipboard.writeText(text).then(
      () => {
        say(this.id, { copied: [...text].length });
        clearTimeout(this.copied);
        this.copied = setTimeout(() => say(this.id, { copied: null }), COPIED);
      },
      () => {},
    );
  }

  private askMachine() {
    const kept = keptOf(this.id);
    if (!kept?.up) return;
    const before = atWorkIn(this.id);
    lookAt(placeOf(this.id, kept), kept.pid).then(
      (found) => {
        this.watch.found(found);
        // Of a line that was sent meanwhile it says nothing.
        if (atWorkIn(this.id) === before) setAtWork(this.id, { used: true, program: found.program, ...(!found.busy && { idle: true }) });
      },
      () => {},
    );
  }

  /** On a slow link it is asked while there is time, so that a tab with nothing running closes at once. */
  private askAhead(waits: boolean) {
    clearTimeout(this.settling);
    if (waits && (linkOf(keptOf(this.id)?.envId ?? "")?.latency ?? 0) > FAR) this.settling = setTimeout(() => this.askMachine(), QUIET);
  }

  /** Where a link goes, said while the pointer is on it: its words may say another place. */
  private point(url: string | null) {
    const link = url && URL.parse(url)?.href;
    if (saidOf(this.id).link !== (link || null)) say(this.id, { link: link || null });
  }

  private follow = (event: MouseEvent, url: string) => {
    const to = URL.parse(url);
    const kept = keptOf(this.id);
    if (!to || !/^https?:$/.test(to.protocol) || !kept) return;
    if (event.metaKey || event.ctrlKey) void crewHost()?.openUrl(to.href);
    else openPage(kept.workspaceId, to.href, undefined, kept.envId);
  };

  find() {
    const { find } = saidOf(this.id);
    const chosen = this.term.getSelection().trim();
    const query = chosen && !chosen.includes("\n") ? chosen : (find?.query ?? "");
    say(this.id, { find: { asked: (find?.asked ?? 0) + 1, query, found: null } });
    this.lookFor(query);
  }

  lookFor(query: string) {
    const { find } = saidOf(this.id);
    if (!find) return;
    say(this.id, { find: { ...find, query, found: query ? find.found : null } });
    if (!query) return this.search.clearDecorations();
    // From where the reader is, up: what was printed last is what is looked for most.
    this.search.findPrevious(query, { decorations: this.marks(), incremental: true });
  }

  stepMatch(by: 1 | -1) {
    const { find } = saidOf(this.id);
    if (!find?.query) return;
    const how = { decorations: this.marks() };
    if (by > 0) this.search.findNext(find.query, how);
    else this.search.findPrevious(find.query, how);
  }

  stopFinding() {
    this.search.clearDecorations();
    say(this.id, { find: null });
    this.term.focus();
  }

  private marks() {
    const { match, matchNow } = lookOf(this.slot!);
    return { matchBackground: match, matchOverviewRuler: match, activeMatchBackground: matchNow, activeMatchColorOverviewRuler: matchNow };
  }

  close() {
    for (const timer of [this.copied, this.reading, this.settling]) clearTimeout(timer);
    for (const off of this.offs) off();
    this.run.close();
    this.webgl?.dispose();
    this.term.dispose();
    this.box.remove();
    forgetSaid(this.id);
  }
}

const views = new Map<string, TerminalView>();

/** The one screen of that terminal, made the first time its tab is open. */
export function viewOf(workspaceId: string, id: string): TerminalView {
  let view = views.get(id);
  if (!view) views.set(id, (view = new TerminalView(id, workspaceId)));
  return view;
}

onTerminalClosed((id) => {
  views.get(id)?.close();
  views.delete(id);
});
addEventListener("pagehide", () => {
  for (const view of views.values()) view.keepModes();
});

export const toggleAloud = () => setAloud(!useTerminals.getState().aloud);
