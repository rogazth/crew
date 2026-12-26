import { highlightCode, tagHighlighter, tags } from "@lezer/highlight";
import { languageCalled, loadLanguage } from "./languages";

/** What tells the parts of code apart, for the editor and for any block of it. Their colours are in kit/code.css: four, and the rest is ink. */
export const inks = tagHighlighter([
  { tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword, tags.modifier, tags.self, tags.meta], class: "ink-word" },
  { tag: [tags.string, tags.special(tags.string), tags.character, tags.attributeValue, tags.regexp, tags.inserted], class: "ink-string" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.escape, tags.unit, tags.color, tags.constant(tags.name), tags.deleted], class: "ink-value" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.function(tags.definition(tags.variableName)), tags.typeName, tags.className, tags.namespace, tags.tagName, tags.macroName, tags.labelName, tags.heading], class: "ink-name" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment, tags.quote], class: "ink-aside" },
  { tag: [tags.punctuation, tags.bracket, tags.separator, tags.angleBracket, tags.processingInstruction], class: "ink-mark" },
  { tag: tags.heading, class: "ink-heading" },
  { tag: tags.strong, class: "ink-strong" },
  { tag: tags.emphasis, class: "ink-emphasis" },
  { tag: [tags.link, tags.url], class: "ink-link" },
  { tag: tags.strikethrough, class: "ink-struck" },
]);

/** A stretch of code, and the classes it is drawn with (kit/code.css). */
export type Inked = { text: string; className: string };

/** Longer than this it is plain: colours would come later than whoever reads it. */
const MOST = 200_000;

/** A block of code by lines, each cut where its colour changes. `language`: as a fence says it. Null when it is one nobody here knows. */
export async function highlight(code: string, language: string): Promise<Inked[][] | null> {
  const name = languageCalled(language);
  if (!name || code.length > MOST) return null;
  const { language: known } = await loadLanguage(name);
  const lines: Inked[][] = [[]];
  highlightCode(
    code,
    known.parser.parse(code),
    inks,
    (text, className) => void lines.at(-1)!.push({ text, className }),
    () => void lines.push([]),
  );
  return lines;
}
