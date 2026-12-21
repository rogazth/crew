import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { resolveTheme } from "@pierre/diffs";
import { Editor } from "@pierre/diffs/edit";
import { normalizeThemeColors } from "@pierre/theming/color";
import { CodeView, EditProvider } from "@pierre/diffs/react";
import { useDarkScheme } from "../../hooks/useDarkScheme";
import { editorSessions } from "../../lib/editorSessions";
import { fileKey } from "../../lib/fileKey";
import { onReveal, pendingReveal, type Reveal } from "../../lib/reveal";
import { onDiscard } from "../../lib/unsavedEdits";
import {
  OFFLOAD_HIGHLIGHT_MIN_LENGTH,
  THEME,
  TOKENIZE_MAX_LENGTH,
  TOKENIZE_MAX_LINE_LENGTH,
} from "../../lib/highlighting";

type Props = {
  path: string;
  /** The machine the file is on. */
  envId: string;
  name: string;
  /** The text to start from: the disk's, or edits kept from before the tab went away. */
  loaded: string;
  onChange: (contents: string) => void;
};

const OPTIONS = {
  theme: THEME,
  disableFileHeader: true,
  overflow: "scroll" as const,
  tokenizeMaxLineLength: TOKENIZE_MAX_LINE_LENGTH,
  // Read by the @pierre/diffs patch: a bigger file is highlighted off the main thread.
  offloadHighlightMinLength: OFFLOAD_HIGHLIGHT_MIN_LENGTH,
};

/**
 * A tab switch unmounts the editor. With `persistState` an Editor keeps each
 * file's document, undo history, selection and scroll across its detach and
 * attach, but only for its own life: so each file keeps one Editor, which the
 * next mount attaches again while it still holds the text the file starts from.
 * Otherwise the library would put its cached document over `loaded`.
 */
const sessions = editorSessions<Editor<unknown>>(20);
// A close that discards a file's edits takes its undo history with them.
onDiscard((key) => sessions.drop(key));

export function CodeEditor({ path, envId, name, loaded, onChange }: Props) {
  const key = fileKey(envId, path);
  // Mounts show one file at a time (the Surface is keyed by it), so a file's
  // Editor is never attached twice.
  const [editor] = useState(() => sessions.take(key, loaded, () => new Editor({ persistState: true })));

  const host = useRef<HTMLDivElement>(null);
  const dark = useDarkScheme();
  // The lines paint their own background and stop at the last one; the pane
  // takes the same colour so a short file still fills the window.
  const [paper, setPaper] = useState<string>();
  const last = useRef(loaded);
  const options = useMemo(() => ({ ...OPTIONS, themeType: dark ? ("dark" as const) : ("light" as const) }), [dark]);

  // A search result's match: on screen and selected, once the Editor has the document.
  useEffect(() => {
    let frame = 0;
    const reveal = (at: Reveal, tries = 30) => {
      cancelAnimationFrame(frame);
      try {
        const start = { line: at.line - 1, character: at.from };
        editor.focus({ lineNumber: at.line, character: at.from });
        editor.setSelections([{ start, end: { line: at.line - 1, character: at.to }, direction: "forward" }]);
        // The library brings the caret to the nearest edge; a jump from a search reads better centred.
        frame = requestAnimationFrame(() => centreLine(host.current, at.line));
      } catch {
        // Not attached yet: the document arrives with the CodeView's first paint.
        if (tries > 0) frame = requestAnimationFrame(() => reveal(at, tries - 1));
      }
    };
    const waiting = pendingReveal(key);
    if (waiting) frame = requestAnimationFrame(() => reveal(waiting));
    const off = onReveal(key, reveal);
    return () => {
      cancelAnimationFrame(frame);
      off();
    };
  }, [editor, key]);

  // From the theme itself, not the painted lines: those still wear the last
  // theme for a frame or two after a switch, and a read then sticks.
  useEffect(() => {
    let live = true;
    resolveTheme(THEME[dark ? "dark" : "light"])
      .then((resolved) => live && setPaper(normalizeThemeColors(resolved).bg))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [dark]);

  // A click below the last line belongs to the document: the caret goes to its end.
  const focusEnd = (event: MouseEvent<HTMLElement>) => {
    if ((event.target as Element).closest("diffs-container")) return;
    const rows = last.current.split("\n");
    event.preventDefault();
    editor.focus({ lineNumber: rows.length, character: (rows[rows.length - 1] ?? "").length });
  };

  // One item, so CodeView is really "a virtualized File". A stable cacheKey and
  // id are what the Editor keeps the file's state under. `loaded` never changes
  // under a mount: the disk's text taken over the editor's is a new one.
  const items = useMemo(
    () => [
      {
        id: key,
        type: "file" as const,
        // The library's own cap counts lines; this one is the characters FileEditor labels "plain text".
        file: { name, contents: loaded, cacheKey: key, ...(loaded.length > TOKENIZE_MAX_LENGTH && { lang: "text" as const }) },
        edit: true,
      },
    ],
    [loaded, name, key],
  );

  // The `overflow-auto` is on the root itself: the library listens for `scroll`
  // there but never styles it.
  return (
    <div ref={host} data-code-editor className="contents" onMouseDown={focusEnd}>
      <EditProvider
        createEditor={(options) => {
          // The options carry this CodeView's change listener.
          editor.setOptions(options);
          return editor;
        }}
      >
        <CodeView
          items={items}
          options={options}
          editorOptions={{ persistState: true }}
          className="h-full min-h-0 overflow-auto"
          style={{ backgroundColor: paper }}
          onItemEditChange={(_item, file) => {
            const contents = file.contents;
            last.current = contents;
            sessions.edited(key, editor, contents);
            onChange(contents);
          }}
        />
      </EditProvider>
    </div>
  );
}

/**
 * Scrolls the pane so one-based `line` sits in its middle. The lines live in the
 * library's shadow root; the pane is the CodeView's own root, which scrolls.
 */
function centreLine(host: HTMLElement | null, line: number) {
  const scroller = host?.firstElementChild;
  const shadow = scroller?.querySelector("diffs-container")?.shadowRoot;
  const element = shadow?.querySelector(`[data-line="${line}"][data-line-type]`);
  if (!(scroller instanceof HTMLElement) || !element) return;
  const pane = scroller.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  scroller.scrollTop += box.top - pane.top - (scroller.clientHeight - box.height) / 2;
}
