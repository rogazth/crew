/** How words are looked for in files. */
export type Matching = { caseSensitive: boolean; wholeWord: boolean; regex: boolean };

export const LOOSE: Matching = { caseSensitive: false, wholeWord: false, regex: false };

export const sameMatching = (a: Matching, b: Matching): boolean => a.caseSensitive === b.caseSensitive && a.wholeWord === b.wholeWord && a.regex === b.regex;
