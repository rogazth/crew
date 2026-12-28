const LETTERS = new Intl.Segmenter();
const first = (word: string) => LETTERS.segment(word).containing(0)?.segment.toUpperCase() ?? "";

/** The first letters of the first and last words. A letter is what a person counts as one: an emoji is too. */
export function initials(name: string): string {
  const words = name.split(/[\s\-_.]+/).filter(Boolean);
  if (words.length === 0) return "?";
  return words.length === 1 ? first(words[0]!) : first(words[0]!) + first(words.at(-1)!);
}

/** As many of them as can be read on a tile this large: one on a small one. */
export const lettersFor = (name: string, size: number): string => (size < 24 ? (LETTERS.segment(initials(name)).containing(0)?.segment ?? "") : initials(name));
