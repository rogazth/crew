import { isolateHistory } from "@codemirror/commands";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { unlinked, withLinks } from "../../../../lib/composing";
import { isAddress } from "../../../../lib/marks";
import { linkTo, markdownOfHtml, plainLists } from "../../../../lib/pastedHtml";
import { isLongPaste } from "../../../../lib/extras";
import { extras, setExtras } from "./extras";
import { inCode, itemAt, marksAround } from "./looks";
import { mentionsOf, mentionTag, names, putTag } from "./tags";

/** The same words with who is in them, for this field or for another one that reads Markdown. */
const MARKDOWN = "text/markdown";

/** What is chosen. From an item's first letter, over more lines than its own, its mark goes too: it can't be chosen by itself. */
function chosenIn(state: EditorState): { from: number; to: number } {
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  const item = itemAt(state, from);
  return { from: item && to > line.to && from === line.from + item.opens ? line.from : from, to };
}

function copy(event: ClipboardEvent, view: EditorView): boolean {
  const { state } = view;
  const { from, to } = chosenIn(state);
  event.preventDefault();
  if (from === to || !event.clipboardData) return true;
  const text = state.sliceDoc(from, to);
  const picked = mentionsOf(state).flatMap((one) => (one.at >= from && one.at < to ? { ...one, at: one.at - from } : []));
  event.clipboardData.setData("text/plain", text);
  event.clipboardData.setData(MARKDOWN, withLinks(text, state.facet(names).who(), picked));
  if (event.type === "cut") view.dispatch({ changes: { from, to }, selection: { anchor: from }, scrollIntoView: true, userEvent: "delete.cut" });
  return true;
}

function paste(event: ClipboardEvent, view: EditorView): boolean {
  const data = event.clipboardData;
  const plain = data?.getData("text/plain").replace(/\r\n?/g, "\n") ?? "";
  if (!data || (!plain && !data.getData("text/html"))) return false;
  event.preventDefault();
  const { state } = view;
  let { from, to } = state.selection.main;
  const chosen = state.sliceDoc(from, to);
  const alone = plain.trim();
  if (inCode(state, from)) {
    view.dispatch({ ...state.replaceSelection(plain), scrollIntoView: true, userEvent: "input.paste" });
    return true;
  }
  // An address over words is where they go.
  if (chosen.trim() && !chosen.includes("\n") && isAddress(alone) && !isAddress(chosen.trim()) && !marksAround(state, from).some((mark) => mark.from < to && from < mark.to)) {
    const link = linkTo(chosen, alone);
    view.dispatch({ changes: { from, to, insert: link }, selection: { anchor: from + link.length }, scrollIntoView: true, userEvent: "input.paste" });
    return true;
  }
  const { text: said, named } = unlinked(data.getData(MARKDOWN) || markdownOfHtml(data.getData("text/html")) || plainLists(plain));
  // What comes from a field is what one is writing, moved.
  if (isLongPaste(said) && !data.getData(MARKDOWN)) {
    const held = [...state.field(extras), { id: crypto.randomUUID(), kind: "paste" as const, text: said }];
    view.dispatch({ ...state.replaceSelection(""), effects: setExtras.of(held), annotations: isolateHistory.of("full"), scrollIntoView: true, userEvent: "input.paste" });
    return true;
  }
  const item = itemAt(state, from);
  const line = state.doc.lineAt(from);
  let indent = "";
  // A list in an empty item goes in its place, as deep as it was.
  if (item && from === to && /^(?:[-*]|\d{1,3}[.)]) /.test(said) && !line.text.slice(item.opens).trim()) {
    indent = /^[ \t]*/.exec(line.text)![0];
    [from, to] = [line.from, line.to];
  }
  const text = indent ? said.replace(/^/gm, indent) : said;
  const placeOf = (at: number) => from + at + indent.length * said.slice(0, at).split("\n").length;
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
    effects: named.map((mention) => putTag.of(mentionTag({ ...mention, at: placeOf(mention.at) }))),
    scrollIntoView: true,
    userEvent: "input.paste",
  });
  return true;
}

export const clipboard = EditorView.domEventHandlers({ copy, cut: copy, paste });
