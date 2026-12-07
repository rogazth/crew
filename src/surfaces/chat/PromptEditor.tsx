// react-doctor-disable-next-line react-doctor/prefer-dynamic-import -- the composer is on screen from the start
import { defaultKeymap, history, historyKeymap, insertNewline, undoDepth } from "@codemirror/commands";
// react-doctor-disable-next-line react-doctor/prefer-dynamic-import -- the composer is on screen from the start
import { Annotation, Compartment, EditorState, StateEffect, StateField, Transaction, type Range, type Text } from "@codemirror/state";
// react-doctor-disable-next-line react-doctor/prefer-dynamic-import -- the composer is on screen from the start
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  placeholder as placeholderText,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { fileTypeIconElement } from "../../chrome/fileIconSprite";
import { listColumns, listItemAt, listLines, listStart, renumber, type TextEdit } from "../../lib/composerFormat";
import type { AgentIcon } from "../../hooks/useAgentIcons";
import { agentRuns } from "../../lib/agentMentions";
import { linkRuns } from "../../lib/composerLinks";
import { openLink } from "../../lib/external";
import { IS_MAC } from "../../lib/hotkey";
import { isSiteIconHit, siteHost, siteIconFound, siteIconUrl } from "../../lib/siteIcons";
import { splitMentions } from "../../lib/mentions";
import type { CommandEntry } from "../../lib/protocol";
import { splitTokens } from "../../lib/slashCommands";
import { AnchoredLinkCard, OPEN_DELAY_MS } from "./LinkHoverCard";

/** What the composer drives the field by: the text and caret are plain string offsets, as in a textarea. */
export type PromptHandle = {
  focus: () => void;
  /** The text and the selection, read now. */
  read: () => { value: string; from: number; to: number };
  /** Puts the caret at `at` and takes the focus. */
  select: (at: number) => void;
  /** One edit, undone as one by ⌘Z. */
  apply: (edit: TextEdit) => void;
  /** Where the character at `at` starts on screen, in viewport pixels; null when it is not drawn. */
  coordsAt: (at: number) => { left: number; top: number } | null;
};

type Props = {
  ref?: Ref<PromptHandle>;
  value: string;
  placeholder: string;
  label: string;
  /** Files the draft may name: an `@path` among them becomes a chip. */
  known: ReadonlySet<string>;
  /** Bots, sessions and worktrees the draft may name: an `@name` among them becomes a chip. */
  agents?: readonly ChipAgent[];
  /** Commands and skills: a `/name` among them becomes a chip. */
  entries: readonly CommandEntry[];
  onChange: (value: string, caret: number) => void;
  /** Where the caret is; -1 once the field has lost the focus. */
  onCaret: (caret: number) => void;
  /** Runs before the editor's own keys; preventing the event's default keeps them from running. */
  onKeyDown: (event: KeyboardEvent) => void;
  onPasteFiles: (files: File[]) => void;
  /** The centred field is two lines tall. It changes in the commit that reveals a tab. */
  roomy?: boolean;
};

/** A bot, session, subagent, worktree or browser tab an `@name` chip can stand for (its `kind`), with the icon it wears. */
type ChipAgent = { name: string; icon?: AgentIcon | undefined; kind?: string };
const NO_AGENTS: readonly ChipAgent[] = [];

/** A change the composer made to the draft, not the user typing: it is not reported back. */
const fromOutside = Annotation.define<boolean>();

type ChipSource = { known: ReadonlySet<string>; agents: readonly ChipAgent[]; entries: readonly CommandEntry[] };
const setSource = StateEffect.define<ChipSource>();
const source = StateField.define<ChipSource>({
  create: () => ({ known: new Set(), agents: [], entries: [] }),
  update: (value, tr) => tr.effects.reduce((next, effect) => (effect.is(setSource) ? effect.value : next), value),
});

// Lucide's glyphs, drawn inside a skill's or a command's square; a file or folder wears the explorer's icon.
const ICONS: Record<string, string> = {
  skill:
    '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  command: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
  worktree:
    '<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
};

const AGENT_KINDS = new Set(["bot", "session", "subagent", "worktree", "tab"]);
const SVG = (paths: string, className: string) =>
  `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
// Lucide's square-terminal: a session whose CLI has no mark, as the transcript's mention draws it.
const TERMINAL = '<path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>';

/**
 * An `@name` of a bot, a session or a worktree, as the transcript's `Mention` draws it
 * (`.crew-mention`): its mark and its name, a bot's in its face's color. The composer's
 * chips are drawn outside React, so this is that component's markup, not a look of its own.
 */
function mentionElement(text: string, kind: string, icon: AgentIcon | undefined): HTMLElement {
  const chip = document.createElement("span");
  chip.className = "crew-mention";
  chip.dataset.chip = "";
  chip.dataset.kind = kind;
  if (kind === "bot" && icon?.ink) chip.style.setProperty("--mention-ink", icon.ink);
  if (kind === "worktree") chip.insertAdjacentHTML("beforeend", SVG(ICONS.worktree!, "crew-mention-mark"));
  else if (kind === "tab" && !icon) chip.insertAdjacentHTML("beforeend", SVG(ICONS.globe!, "crew-mention-mark"));
  else if (icon && !icon.mask) {
    const face = document.createElement("img");
    face.className = kind === "bot" ? "crew-mention-face" : "crew-mention-mark";
    face.src = icon.src;
    face.alt = "";
    chip.append(face);
  } else if (icon) {
    const mark = document.createElement("span");
    mark.className = "crew-mention-mark";
    mark.dataset.mask = "";
    mark.style.mask = mark.style.webkitMask = `url("${icon.src}") center / contain no-repeat`;
    chip.append(mark);
  } else chip.insertAdjacentHTML("beforeend", SVG(TERMINAL, "crew-mention-mark"));
  const name = document.createElement("span");
  name.className = "crew-mention-name";
  name.textContent = text.slice(1);
  chip.append(name);
  return chip;
}

/** An `@path`, a command or a skill as one thing: its icon (the explorer's, for a file), then its name. An agent is a mention. */
class ChipWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly kind: string,
    readonly icon?: AgentIcon,
  ) {
    super();
  }
  eq(other: ChipWidget) {
    return other.text === this.text && other.kind === this.kind && other.icon?.src === this.icon?.src;
  }
  toDOM() {
    if (AGENT_KINDS.has(this.kind)) return mentionElement(this.text, this.kind, this.icon);
    const chip = document.createElement("span");
    chip.className = "cm-chip";
    chip.dataset.chip = "";
    chip.dataset.kind = this.kind;
    // A file's chip shows its name alone; the whole path is on hover, as the transcript's file chip has it.
    if (this.kind === "file" || this.kind === "folder") chip.title = this.text.slice(1);
    const icon = document.createElement("span");
    icon.className = "cm-chip-icon";
    const path = this.text.slice(1);
    if (this.kind === "file" || this.kind === "folder") icon.append(fileTypeIconElement(path, this.kind === "folder"));
    else
      icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${ICONS[this.kind] ?? ""}</svg>`;
    const label = document.createElement("span");
    label.className = "cm-chip-label";
    const name = path.replace(/\/$/, "");
    label.textContent = this.kind === "file" || this.kind === "folder" ? (name.split("/").pop() ?? name) : name;
    chip.append(icon, label);
    return chip;
  }
  ignoreEvent() {
    return false;
  }
}

/** Where every chip-worthy run of the text is, and what it is. */
function chipRuns(text: string, { known, agents, entries }: ChipSource) {
  const runs: { from: number; to: number; text: string; kind: string; icon?: AgentIcon | undefined }[] = [];
  let at = 0;
  for (const part of splitTokens(text, entries)) {
    if (part.kind === "token") {
      const entry = entries.find((one) => one.name === part.name);
      runs.push({ from: at, to: at + part.text.length, text: part.text, kind: entry?.kind === "command" ? "command" : "skill" });
    } else {
      let inner = at;
      for (const piece of splitMentions(part.text, known as Set<string>)) {
        if (piece.kind === "mention") {
          runs.push({ from: inner, to: inner + piece.text.length, text: piece.text, kind: piece.text.endsWith("/") ? "folder" : "file" });
        }
        inner += piece.text.length;
      }
    }
    at += part.text.length;
  }
  // An `@name` is a chip where nothing else already is.
  for (const run of agentRuns(text, agents)) {
    if (runs.some((other) => other.from < run.to && run.from < other.to)) continue;
    runs.push({ from: run.from, to: run.to, text: text.slice(run.from, run.to), kind: run.agent.kind ?? "session", icon: run.agent.icon });
  }
  return runs;
}

/**
 * The chips. A run becomes one once the caret is off it (a picked file or command leaves the caret past
 * its space), so one still being typed stays text; from then on it is one atomic thing that the caret
 * steps over and one Backspace takes away. It goes back to text only if its run stops matching.
 */
const chips = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    const sourced = tr.effects.some((effect) => effect.is(setSource));
    if (!tr.docChanged && !tr.selection && !sourced) return value;
    const doc = tr.state.doc.toString();
    const head = tr.state.selection.main.head;
    const kept = new Map<number, Range<Decoration>>();
    const mapped = value.map(tr.changes);
    const runs = chipRuns(doc, tr.state.field(source));
    const byFrom = new Map(runs.map((run) => [run.from, run]));
    mapped.between(0, doc.length, (from, to, deco) => {
      const run = byFrom.get(from);
      const widget = deco.spec.widget as ChipWidget;
      if (run && run.to === to && widget.text === run.text && widget.icon?.src === run.icon?.src) kept.set(from, deco.range(from, to));
    });
    for (const run of runs) {
      if (kept.has(run.from) || (head >= run.from && head <= run.to)) continue;
      kept.set(run.from, Decoration.replace({ widget: new ChipWidget(run.text, run.kind, run.icon) }).range(run.from, run.to));
    }
    return Decoration.set([...kept.values()], true);
  },
  provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))],
});

const CODE = /`[^`\n]+`/g;

/** A list marker drawn as a bullet or its number, in a column of its own that the item's lines hang from. */
class MarkerWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly box: string,
    readonly depth: number,
  ) {
    super();
  }
  eq(other: MarkerWidget) {
    return other.label === this.label && other.box === this.box && other.depth === this.depth;
  }
  toDOM() {
    const mark = document.createElement("span");
    mark.className = "cm-li-mark";
    // A task shows its box alone, as a checklist does; a bullet its dot, by depth; a number itself.
    if (this.box) {
      const box = document.createElement("span");
      box.className = "cm-li-box";
      if (/x/i.test(this.box)) box.dataset.done = "";
      mark.append(box);
    } else if (this.label) mark.textContent = this.label;
    else mark.dataset.bullet = String(this.depth % 3);
    return mark;
  }
}

/**
 * What the draft's markdown looks like: list markers as bullets, and inline code as a pill whose ticks are
 * hidden, as Slack does. `atomic` is the part the caret steps over whole: the markers and the ticks, not
 * the code, which stays editable.
 */
function markdownDecorations(view: EditorView): { all: DecorationSet; atomic: DecorationSet } {
  const ranges: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const items = new Map(listLines(view.state.doc.toString()).map((item) => [item.lineStart, item]));
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = view.state.doc.lineAt(pos);
      const item = items.get(line.from);
      if (item) {
        const box = /\[[ xX]\]/.exec(item.gap)?.[0] ?? "";
        const mark = Decoration.replace({ widget: new MarkerWidget(item.label, box, item.depth) }).range(line.from, item.contentStart);
        const { pad, mark: column } = listColumns(item);
        ranges.push(
          Decoration.line({
            class: "cm-li",
            attributes: { style: `--li-pad: ${pad}; --li-mark: ${column}` },
          }).range(line.from),
          mark,
        );
        atomic.push(mark);
      }
      for (const match of line.text.matchAll(CODE)) {
        const start = line.from + match.index;
        const end = start + match[0].length;
        const ticks = [Decoration.replace({}).range(start, start + 1), Decoration.replace({}).range(end - 1, end)];
        ranges.push(Decoration.mark({ class: "cm-icode" }).range(start + 1, end - 1), ...ticks);
        atomic.push(...ticks);
      }
      pos = line.to + 1;
    }
  }
  return { all: Decoration.set(ranges, true), atomic: Decoration.set(atomic, true) };
}

/**
 * Backspace just past a code pill would take its hidden closing tick and undo the pill; as in Slack, it
 * takes the code's last character instead, and the pill's last character takes the whole pill.
 */
function backspaceCode(view: EditorView): boolean {
  const { head, empty } = view.state.selection.main;
  if (!empty) return false;
  const line = view.state.doc.lineAt(head);
  for (const match of line.text.matchAll(CODE)) {
    const start = line.from + match.index;
    const end = start + match[0].length;
    if (head !== end) continue;
    const whole = end - start === 3;
    view.dispatch({
      changes: whole ? { from: start, to: end } : { from: end - 2, to: end - 1 },
      selection: { anchor: whole ? start : end - 1 },
      userEvent: "delete.backward",
    });
    return true;
  }
  return false;
}

/** True when `pos` is in a list item's indent or marker, where an edit changes the list and not its text. */
function inMarker(doc: Text, pos: number): boolean {
  const line = doc.lineAt(pos);
  const item = listItemAt(line.text, 0);
  return item !== null && pos - line.from < item.contentStart;
}

/**
 * Numbered lists keep count: an edit that changes a list (a line made or taken, a marker typed, an item
 * moved in or out) also renumbers the items around it, as part of the same edit, so one undo takes both.
 * Typing in an item's text renumbers nothing, and neither does a paste, which goes in as it was copied.
 */
const renumbering = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(fromOutside)) return tr;
  if (["input.paste", "input.drop", "input.type.compose", "undo", "redo"].some((event) => tr.isUserEvent(event))) return tr;
  const before = tr.startState.doc;
  const after = tr.newDoc;
  const at: number[] = [];
  let was = -1;
  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    const lines = inserted.lines > 1 || before.lineAt(fromA).number !== before.lineAt(toA).number;
    if (!lines && !inMarker(before, fromA) && !inMarker(after, fromB)) return;
    at.push(fromB, toB);
    if (was === -1) was = fromA;
  });
  if (at.length === 0) return tr;
  const changes = renumber(after.toString(), at, listStart(before.toString(), was));
  return changes.length === 0 ? tr : [tr, { changes, sequential: true }];
});

const markdown = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    atomic: DecorationSet;
    constructor(view: EditorView) {
      ({ all: this.decorations, atomic: this.atomic } = markdownDecorations(view));
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) ({ all: this.decorations, atomic: this.atomic } = markdownDecorations(update.view));
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
  },
);

/** A web address's favicon before it, as the transcript's link wears it; nothing until it proves a real one. */
class FaviconWidget extends WidgetType {
  constructor(readonly host: string) {
    super();
  }
  eq(other: FaviconWidget) {
    return other.host === this.host;
  }
  toDOM() {
    const icon = document.createElement("img");
    icon.className = "crew-site-icon cm-link-icon";
    icon.alt = "";
    icon.draggable = false;
    const known = siteIconFound.get(this.host);
    if (known !== true) icon.style.display = "none";
    if (known === false) return icon;
    icon.onload = () => {
      const hit = isSiteIconHit(icon);
      siteIconFound.set(this.host, hit);
      icon.style.display = hit ? "" : "none";
    };
    icon.onerror = () => siteIconFound.set(this.host, false);
    icon.src = siteIconUrl(this.host);
    return icon;
  }
}

/**
 * Web addresses in the draft, drawn as the transcript draws a link: favicon, then the
 * address underlined. It stays text: the caret goes in, typing changes it, and the look
 * follows (`linkRuns` runs again). ⌘-click (Ctrl on Windows and Linux) opens it.
 */
function linkDecorations(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = view.state.doc.lineAt(pos);
      for (const run of linkRuns(line.text)) {
        const start = line.from + run.from;
        const host = siteHost(run.url);
        if (host) ranges.push(Decoration.widget({ widget: new FaviconWidget(host), side: -1 }).range(start));
        ranges.push(Decoration.mark({ class: "cm-link", attributes: { "data-url": run.url } }).range(start, line.from + run.to));
      }
      pos = line.to + 1;
    }
  }
  return Decoration.set(ranges, true);
}

const links = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = linkDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) this.decorations = linkDecorations(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const linkAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>(".cm-link") : null);
const modHeld = (event: MouseEvent) => (IS_MAC ? event.metaKey : event.ctrlKey);
/** What the hover card says about opening a link from the field, where a plain click places the caret. */
const OPEN_HINT = IS_MAC ? "⌘-click to open" : "Ctrl+click to open";

/**
 * The composer's field: a CodeMirror editor over the plain-markdown draft. Mentions, commands and skills
 * show as chips and list items as real list lines, while the text underneath stays exactly what is sent.
 */
export function PromptEditor({ ref, value, placeholder, label, known, agents = NO_AGENTS, entries, onChange, onCaret, onKeyDown, onPasteFiles, roomy = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  // The height fit, shared with the commit below so a mode change snaps before paint.
  const fitBox = useRef<() => void>(() => {});
  const [prompt] = useState(() => new Compartment());
  // The editor is made once; it calls whatever the latest render handed in.
  const latest = useRef({ onChange, onCaret, onKeyDown, onPasteFiles });
  useLayoutEffect(() => {
    latest.current = { onChange, onCaret, onKeyDown, onPasteFiles };
  });
  // The link under the pointer, and whether its card is up: set after a rest, kept while the pointer is on the card.
  const [linkCard, setLinkCard] = useState<{ href: string; anchor: HTMLElement } | null>(null);
  const [overLink, setOverLink] = useState(false);
  const linkTimers = useRef<{ open?: ReturnType<typeof setTimeout>; close?: ReturnType<typeof setTimeout>; at?: HTMLElement | null }>({});
  const linkHover = useRef({
    enter: (anchor: HTMLElement) => {
      const timers = linkTimers.current;
      clearTimeout(timers.close);
      if (timers.at === anchor) return;
      timers.at = anchor;
      clearTimeout(timers.open);
      const href = anchor.dataset.url ?? "";
      timers.open = setTimeout(() => {
        setLinkCard({ href, anchor });
        setOverLink(true);
      }, OPEN_DELAY_MS);
    },
    leave: () => {
      const timers = linkTimers.current;
      timers.at = null;
      clearTimeout(timers.open);
      clearTimeout(timers.close);
      timers.close = setTimeout(() => setOverLink(false), 150);
    },
    /** Typing moves the text under the card: it goes at once. */
    drop: () => {
      const timers = linkTimers.current;
      timers.at = null;
      clearTimeout(timers.open);
      clearTimeout(timers.close);
      setOverLink(false);
    },
  });
  useEffect(() => {
    const timers = linkTimers.current;
    return () => {
      clearTimeout(timers.open);
      clearTimeout(timers.close);
    };
  }, []);

  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        // A draft that was already there is carried on from its end, not written in front of.
        selection: { anchor: value.length },
        extensions: [
          history(),
          EditorView.lineWrapping,
          source,
          chips,
          renumbering,
          markdown,
          links,
          prompt.of([placeholderText(placeholder), EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false" })]),
          EditorView.domEventHandlers({
            keydown: (event) => {
              latest.current.onKeyDown(event);
              return event.defaultPrevented;
            },
            mousedown: (event) => {
              const link = linkAt(event.target);
              if (!link || !modHeld(event)) return false;
              event.preventDefault();
              linkHover.current.drop();
              openLink(link.dataset.url ?? "", event);
              return true;
            },
            mouseover: (event) => {
              const link = linkAt(event.target);
              if (link) linkHover.current.enter(link);
              else if (linkTimers.current.at) linkHover.current.leave();
              return false;
            },
            mouseleave: () => {
              if (linkTimers.current.at) linkHover.current.leave();
              return false;
            },
            paste: (event) => {
              const files = [...(event.clipboardData?.files ?? [])];
              if (files.length === 0) return false;
              event.preventDefault();
              latest.current.onPasteFiles(files);
              return true;
            },
          }),
          keymap.of([{ key: "Shift-Enter", run: insertNewline }, { key: "Backspace", run: backspaceCode }, ...historyKeymap, ...defaultKeymap]),
          EditorView.updateListener.of((update) => {
            const outside = update.transactions.some((tr) => tr.annotation(fromOutside));
            const caret = update.view.hasFocus ? update.state.selection.main.head : -1;
            if (update.docChanged) linkHover.current.drop();
            if (update.docChanged && !outside) latest.current.onChange(update.state.doc.toString(), caret);
            else if (update.docChanged || update.selectionSet || update.focusChanged) latest.current.onCaret(caret);
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
    // The editor lives as long as the composer; the props below reach it through effects.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    view.current?.dispatch({
      effects: prompt.reconfigure([
        placeholderText(placeholder),
        EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false" }),
      ]),
    });
  }, [prompt, placeholder, label]);

  useEffect(() => {
    view.current?.dispatch({ effects: setSource.of({ known, agents, entries }) });
  }, [known, agents, entries]);

  // A draft the composer set (a pick, a send, a starter) replaces only what differs, so the caret and undo keep their place.
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const current = editor.state.doc.toString();
    if (current === value) return;
    // An empty field filled from outside (a stored draft that arrived late, a message that did not go, a
    // starter) is carried on from its end. In a field nobody has typed in, it is no step to undo either:
    // ⌘Z would empty the composer, and with it the stored draft.
    if (current === "") {
      editor.dispatch({
        changes: { from: 0, insert: value },
        selection: { anchor: value.length },
        annotations: [fromOutside.of(true), ...(undoDepth(editor.state) === 0 ? [Transaction.addToHistory.of(false)] : [])],
      });
      return;
    }
    // Text put in front of what is there (a message that did not go) goes in at the start, whatever the
    // two share, and the caret stays in what the user was writing, after it.
    if (value.endsWith(current)) {
      const changes = editor.state.changes({ from: 0, insert: value.slice(0, value.length - current.length) });
      editor.dispatch({ changes, selection: editor.state.selection.map(changes, 1), annotations: fromOutside.of(true) });
      return;
    }
    let start = 0;
    while (start < current.length && start < value.length && current[start] === value[start]) start++;
    let end = 0;
    while (end < current.length - start && end < value.length - start && current[current.length - 1 - end] === value[value.length - 1 - end]) end++;
    editor.dispatch({
      changes: { from: start, to: current.length - end, insert: value.slice(start, value.length - end) },
      annotations: fromOutside.of(true),
    });
  }, [value]);

  // The box eases to the editor's height, so a new line slides in instead of jumping.
  // The first height snaps, and so does any later resize that is not a line the user
  // typed. Opening a tab measures the centred field (two lines) before the transcript
  // lands and the field drops to one; easing that catch-up shifted the composer.
  useLayoutEffect(() => {
    const editor = view.current;
    const outer = box.current;
    if (!editor || !outer) return;
    let primed = false;
    let seen = editor.state.doc.toString();
    const fit = () => {
      // A tab behind another is display:none, so it measures 0. Keeping the last real
      // height means revealing it does not open from nothing.
      const measured = editor.dom.offsetHeight;
      if (measured === 0) return;
      const next = `${measured}px`;
      const text = editor.state.doc.toString();
      const typed = primed && text !== seen;
      seen = text;
      if (outer.style.height === next) {
        primed = true;
        return;
      }
      if (!typed) {
        outer.style.setProperty("transition", "none");
        outer.style.height = next;
        // Commit the snap before the height transition is allowed back on.
        void outer.offsetHeight;
        outer.style.removeProperty("transition");
      } else {
        outer.style.height = next;
      }
      primed = true;
      outer.dataset.eased = "";
    };
    fitBox.current = fit;
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(editor.dom);
    return () => {
      observer.disconnect();
      delete outer.dataset.eased;
      fitBox.current = () => {};
    };
  }, []);

  // The centred field and the docked one trade places in the commit that reveals the
  // tab. Fitting here, before paint, is what keeps that frame from showing the stale height.
  useLayoutEffect(() => {
    fitBox.current();
  }, [roomy]);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => view.current?.focus(),
      read: () => {
        const state = view.current?.state;
        if (!state) return { value, from: value.length, to: value.length };
        return { value: state.doc.toString(), from: state.selection.main.from, to: state.selection.main.to };
      },
      select: (at) => {
        const editor = view.current;
        if (!editor) return;
        editor.focus();
        editor.dispatch({ selection: { anchor: Math.min(at, editor.state.doc.length) }, scrollIntoView: true });
      },
      coordsAt: (at) => {
        const editor = view.current;
        if (!editor) return null;
        const rect = editor.coordsAtPos(Math.min(at, editor.state.doc.length), 1);
        return rect && { left: rect.left, top: rect.top };
      },
      apply: (edit) => {
        const editor = view.current;
        if (!editor) return;
        editor.dispatch({
          changes: { from: edit.start, to: edit.end, insert: edit.insert },
          selection: { anchor: edit.selStart, head: edit.selEnd },
          scrollIntoView: true,
          userEvent: "input",
        });
      },
    }),
    [value],
  );

  return (
    <div ref={box} className="ds-prompt-box" {...(roomy ? { "data-roomy": "" } : {})}>
      <div ref={host} className="ds-prompt" />
      {linkCard ? (
        <AnchoredLinkCard
          href={linkCard.href}
          anchor={linkCard.anchor}
          hovering={overLink}
          hint={OPEN_HINT}
          onPointer={(inside) => (inside ? clearTimeout(linkTimers.current.close) : linkHover.current.leave())}
          onOpened={() => linkHover.current.drop()}
        />
      ) : null}
    </div>
  );
}
