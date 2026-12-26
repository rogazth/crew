import type { IUnicodeVersionProvider } from "@xterm/xterm";

const JOINER = 0x200d;

const width = (properties: number) => ((properties >> 1) & 3) as 0 | 1 | 2;
const kind = (properties: number) => properties >> 3;
const joined = (char: number, wide: 0 | 1 | 2) => ((char & 0xffffff) << 3) | (wide << 1) | 1;

/** The widths of Unicode 11, but an emoji made of several joined is one: the programs that draw boxes count it so, and their sides would part. */
export class JoinedEmoji implements IUnicodeVersionProvider {
  readonly version = "11-joined";

  constructor(private readonly base: IUnicodeVersionProvider) {}

  wcwidth(char: number): 0 | 1 | 2 {
    return this.base.wcwidth(char);
  }

  charProperties(char: number, before: number): number {
    const wide = width(before);
    if (wide > 0 && (char === JOINER || (kind(before) === JOINER && this.wcwidth(char) > 0))) return joined(char, wide);
    return this.base.charProperties(char, before);
  }
}
