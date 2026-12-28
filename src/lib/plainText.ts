/** What Markdown says, without the marks that format it. The paragraphs and the lists stay. */
export const plainText = (markdown: string): string =>
  markdown
    .replace(/^\s*(```.*|---+|\|[\s|:-]+\|)\s*$/gm, "")
    .replace(/^\s*(#{1,6}|>)\s+/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    // Where a note is sent to. Any other name could be a pattern.
    .replace(/\[\^\d+\](?::[ \t]*)?/g, "")
    // Inside a word two underscores are its own.
    .replace(/(\*\*|`)(.+?)\1|(?<!\w)__(.+?)__(?!\w)/g, "$2$3")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export const firstLine = (text: string): string => text.split("\n").find((line) => line.trim())?.trim() ?? "";

/** Its first words, in a line. */
export const plainLine = (markdown: string): string => firstLine(plainText(markdown)).replace(/^(?:[-*+]|\d+[.)])\s+/, "");

export const capitalized = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** Without capitals or accents, to look for it as it may be typed. */
export const plainLetters = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
