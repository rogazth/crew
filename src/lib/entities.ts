const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "\u2014", ndash: "\u2013",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", middot: "\u00b7", times: "×", deg: "°", euro: "€", rarr: "→", larr: "←", uarr: "↑", darr: "↓", check: "✓",
  iexcl: "¡", iquest: "¿", laquo: "«", raquo: "»", szlig: "ß",
}; // prettier-ignore

/** What goes over a letter, or under it: `&eacute;`, `&Ntilde;`. */
const MARKS: Record<string, string> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", tilde: "\u0303", uml: "\u0308", ring: "\u030a", cedil: "\u0327" };

function named(name: string): string | null {
  if (Object.hasOwn(NAMED, name)) return NAMED[name]!;
  const mark = name.slice(1);
  return Object.hasOwn(MARKS, mark) ? (name.charAt(0) + MARKS[mark]!).normalize() : null;
}

/** `&amp;` and its like, as the letters they stand for. */
export function plain(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name) return named(name) ?? whole;
    const code = decimal ? Number(decimal) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
