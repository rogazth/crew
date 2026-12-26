/**
 * What is typed in a terminal, on its way to a machine whose link can freeze or drop. A link that froze takes what is sent and loses it,
 * and nobody knows for a while: so what was typed is held in mind until its machine has answered something asked after it.
 */

/** A piece of what is typed. */
export type Typed = {
  bytes: Uint8Array;
  /** What it says, if it can be shown again. Null for what can't be read, and for what a program may be hiding, as a password. */
  words: string | null;
  /** By the person: a terminal also answers by itself, as where the pointer is. */
  own: boolean;
};

/** `words`: null when it is long, or can't be shown. `maybe`: a part was on its way, and may be there. */
export type Unsent = { words: string | null; maybe: boolean };

/** Nobody goes on with another thing sooner than this: until then the keys are of what was lost. */
const PAUSE = 900;
/** More than this is not kept for a machine that is away: all of it is let go. */
const MOST = 64 * 1024;
/** Read at a glance. */
const SHORT = 60;

/** What a terminal says by itself when a program asks: where the cursor is, what it can do, its colours. */
// eslint-disable-next-line no-control-regex
export const isAnswer = (text: string): boolean => /^\x1b(?:\[[?>\d;]*[cnRuy$]|[\]P])/.test(text);
/** The pointer and the focus, for a program that follows them. */
// eslint-disable-next-line no-control-regex
const isReport = (text: string): boolean => /^\x1b\[(?:[IO]$|M|<[\d;]+[Mm])/.test(text);

const encoder = new TextEncoder();
/** `shown`: it goes on the screen as it is typed. */
export const typed = (text: string, shown: boolean): Typed => ({ bytes: encoder.encode(text), words: shown ? text : null, own: !isAnswer(text) && !isReport(text) });

/** Several pieces as one: crewd turns away the last of many that come at once. */
export function together(parts: readonly Typed[]): Typed {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.bytes.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part.bytes, at);
    at += part.bytes.length;
  }
  const own = parts.filter((part) => part.own);
  return { bytes, words: own.some((part) => part.words === null) ? null : own.map((part) => part.words).join(""), own: own.length > 0 };
}

/** One line of plain letters, as it was left after what was deleted. Null for any other: a key that moves makes another line of it. */
export function lineOf(words: string | null): string | null {
  if (words === null) return null;
  // eslint-disable-next-line no-control-regex
  const plain = words.replace(/\x1b\[20[01]~/g, "").replace(/\r$/, "");
  let line: string[] = [];
  for (const char of plain) {
    if (char === "\x7f") line = line.slice(0, -1);
    else if (/\p{C}/u.test(char)) return null;
    else line.push(char);
  }
  return line.length > 0 && line.length <= SHORT ? line.join("") : null;
}

/** Keeps what is typed whole: it goes in its order, or is let go and said. Never the end of a line without its middle. */
export class Typing {
  /** On its way, and nobody has said it is there. */
  private flying: Typed[] = [];
  /** Typed while its machine is out of reach. */
  private held: { parts: Typed[]; size: number } | null = null;
  private lost: { parts: Typed[]; maybe: boolean } | null = null;
  private lastKey = -Infinity;
  private asking = false;
  /** Goes on each time the link is lost: what was asked before says nothing after. */
  private turn = 0;

  /** `ask` settles once its machine has answered. */
  constructor(
    private readonly send: (bytes: Uint8Array) => void,
    private readonly ask: () => Promise<unknown>,
    private readonly unsent: (what: Unsent) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  type(piece: Typed) {
    if (piece.own) {
      const now = this.now();
      const since = now - this.lastKey;
      this.lastKey = now;
      if (this.lost && since < PAUSE) {
        this.lost.parts.push(piece);
        return this.say(this.lost);
      }
      this.lost = null;
    }
    if (!this.held) return this.go(piece);
    this.held.parts.push(piece);
    this.held.size += piece.bytes.length;
  }

  /** Its machine is out of reach. */
  away() {
    if (this.held) return;
    this.held = { parts: [], size: 0 };
    this.restart();
  }

  /** It is back, and the terminal is the one it was. */
  back() {
    if (!this.held) return;
    const { flying, held } = this;
    this.flying = [];
    this.held = null;
    const maybe = flying.some(({ own }) => own);
    if (!maybe && held.size <= MOST) {
      if (held.size > 0) this.go(together(held.parts));
      return;
    }
    this.lost = { parts: [...flying, ...held.parts].filter(({ own }) => own), maybe };
    this.say(this.lost);
  }

  /** The program is over, or another one starts: what was for it is for nobody else. */
  forget() {
    this.flying = [];
    this.held = this.lost = null;
    this.restart();
  }

  private restart() {
    this.asking = false;
    this.turn++;
  }

  private say({ parts, maybe }: { parts: Typed[]; maybe: boolean }) {
    this.unsent({ words: lineOf(together(parts).words), maybe });
  }

  private go(piece: Typed) {
    this.send(piece.bytes);
    this.flying.push(piece);
    if (!this.asking) void this.confirm();
  }

  /** One question at a time. Its answer says that all that was sent before it is there. */
  private async confirm() {
    const { turn } = this;
    this.asking = true;
    while (this.flying.length > 0) {
      const count = this.flying.length;
      const there = await this.ask().then(
        () => true,
        () => false,
      );
      if (turn !== this.turn) return;
      // The next key asks again.
      if (!there) break;
      this.flying.splice(0, count);
    }
    this.asking = false;
  }
}
