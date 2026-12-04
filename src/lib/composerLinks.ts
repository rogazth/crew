/**
 * The web addresses in a draft, where the composer draws them as links: what a
 * browser's address bar would take, without the sentence's punctuation after it.
 * Inside `code` an address is code, not a link.
 */

export type LinkRun = { from: number; to: number; url: string };

const URL_RUN = /\bhttps?:\/\/[^\s<>"'`]+/gi;
const CODE = /`[^`\n]+`/g;
/** Punctuation that closes the sentence rather than the address. */
const TRAILING = /[.,;:!?'"*_~]+$/;

/** An address's end, past what only ends the sentence: trailing marks, and a `)` it did not open. */
function trimmed(raw: string): string {
  let url = raw;
  for (;;) {
    const before = url;
    url = url.replace(TRAILING, "");
    for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]] as const) {
      while (url.endsWith(close) && url.split(close).length > url.split(open).length) url = url.slice(0, -1);
    }
    if (url === before) return url;
  }
}

export function linkRuns(text: string): LinkRun[] {
  const code: [number, number][] = [...text.matchAll(CODE)].map((match) => [match.index, match.index + match[0].length]);
  const runs: LinkRun[] = [];
  for (const match of text.matchAll(URL_RUN)) {
    const from = match.index;
    if (code.some(([start, end]) => from >= start && from < end)) continue;
    const url = trimmed(match[0]);
    // A bare scheme is no address yet.
    if (!/^https?:\/\/[^/?#]+/i.test(url) || /^https?:\/\/$/i.test(url)) continue;
    runs.push({ from, to: from + url.length, url });
  }
  return runs;
}
