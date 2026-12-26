import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { findNext, findPrevious, search } from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import { crosshairCursor, drawSelection, dropCursor, EditorView, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from "@codemirror/view";
import { inks } from "../../lib/highlight";
import "../../kit/code.css";

/** What a line of prose has no room for goes on under it. A line of code goes on past the side. */
const PROSE = /\.(?:md|markdown|mdx|txt|text|log)$/i;

const MARKS: Record<number, string> = { 0xfeff: "Byte order mark", 0x200b: "Zero width space", 0x202e: "Right to left override" };

/** A line end from another system, in a file that has several kinds, is there and does not show. The rest that would not show, says so. */
function drawHidden(code: number, _said: string | null, shown: string): HTMLElement {
  const mark = document.createElement("span");
  if (code === 13) return mark;
  mark.className = "cm-specialChar";
  mark.textContent = shown;
  mark.title = MARKS[code] ?? `Control character ${code}`;
  return mark;
}

/** What every file is edited with. Its colours are in files.css and kit/code.css. */
export function looks(name: string, indent: string): Extension {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars({ render: drawHidden }),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    EditorState.tabSize.of(4),
    indentUnit.of(indent),
    indentOnInput(),
    syntaxHighlighting(inks),
    bracketMatching(),
    closeBrackets(),
    rectangularSelection(),
    crosshairCursor(),
    // Its bar is the window's own (Bars.tsx), so what it opens is empty.
    search({ createPanel: () => ({ dom: document.createElement("div"), top: true }) }),
    PROSE.test(name) ? EditorView.lineWrapping : [],
    EditorView.contentAttributes.of({ "aria-label": name, spellcheck: "false" }),
    // What is pasted ends its lines as this file does.
    EditorView.clipboardInputFilter.of((text, state) => text.replace(/\r\n?|\n/g, state.lineBreak)),
    keymap.of([
      { key: "F3", run: findNext, shift: findPrevious, preventDefault: true },
      { mac: "Mod-g", run: findNext, shift: findPrevious, preventDefault: true },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...historyKeymap,
      indentWithTab,
    ]),
  ];
}
