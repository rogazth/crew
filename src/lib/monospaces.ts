/** `joins`: it draws => or != as one sign. */
export type Monospace = { name: string; joins: boolean };

/** What the terminal has when nothing is chosen, which every machine has. */
export const SYSTEM_FONT: Monospace = { name: "System", joins: false };

/** A page can't ask which fonts there are, so these are looked for one by one. */
const KNOWN: readonly Monospace[] = [
  { name: "SF Mono", joins: false },
  { name: "Menlo", joins: false },
  { name: "Monaco", joins: false },
  { name: "Consolas", joins: false },
  { name: "0xProto", joins: true },
  { name: "Berkeley Mono", joins: true },
  { name: "Cascadia Code", joins: true },
  { name: "Commit Mono", joins: true },
  { name: "Dank Mono", joins: true },
  { name: "DejaVu Sans Mono", joins: false },
  { name: "Fira Code", joins: true },
  { name: "Geist Mono", joins: true },
  { name: "Hack", joins: false },
  { name: "IBM Plex Mono", joins: false },
  { name: "Inconsolata", joins: true },
  { name: "Iosevka", joins: true },
  { name: "JetBrains Mono", joins: true },
  { name: "Maple Mono", joins: true },
  { name: "Monaspace Neon", joins: true },
  { name: "MonoLisa", joins: true },
  { name: "Roboto Mono", joins: false },
  { name: "Source Code Pro", joins: false },
  { name: "Ubuntu Mono", joins: false },
  { name: "Victor Mono", joins: true },
];

const WORDS = "mmmmmmmmmmlliWW@";

/** Those this machine has. One is there when words are not as wide in it as in what stands for one that is missing. */
export function monospacesHere(): Monospace[] {
  const pen = document.createElement("canvas").getContext("2d");
  if (!pen) return [SYSTEM_FONT];
  const wide = (font: string) => {
    pen.font = `72px ${font}`;
    return pen.measureText(WORDS).width;
  };
  const missing = (["monospace", "serif"] as const).map((other) => ({ other, width: wide(other) }));
  return [SYSTEM_FONT, ...KNOWN.filter(({ name }) => missing.some(({ other, width }) => wide(`"${name}", ${other}`) !== width))];
}

/** The font of `name`, as CSS asks for it. */
export const familyOf = (name: string) => `${name === SYSTEM_FONT.name ? "" : `"${name}", `}ui-monospace, Menlo, Monaco, monospace`;
