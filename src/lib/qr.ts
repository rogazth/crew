/*
 * The square code a phone's camera reads: the bytes of a short text, as ISO 18004 lays them. Only what an address takes, sizes 1 to 6 with the
 * least correction, for on a screen nothing of it is worn: 134 bytes at most.
 */

/** By size: how many bytes it holds, how many correct each of its blocks, and how many blocks. */
const SIZES = [
  [19, 7, 1],
  [34, 10, 1],
  [55, 15, 1],
  [80, 20, 1],
  [108, 26, 1],
  [136, 18, 2],
] as const;

type Bit = 0 | 1;

/** What each square is turned over by, in the eight ways there are. */
const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** The code of a text, by rows; true is dark. Null, if it is too long. */
export function qrOf(text: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  // Its mode and how long it is take 12 bits.
  const at = SIZES.findIndex(([room]) => bytes.length + 2 <= room);
  if (at < 0) return null;
  const words = wordsOf(bytes, SIZES[at]!);
  const drawn = MASKS.map((_, mask) => draw(at + 1, words, mask));
  return drawn.reduce((best, one) => (faults(one) < faults(best) ? one : best));
}

/** The text's bytes with those that correct them, block after block, in the order they are laid. */
function wordsOf(bytes: Uint8Array, [room, check, blocks]: (typeof SIZES)[number]): number[] {
  const nibbles = [4, bytes.length >> 4, bytes.length & 15, ...[...bytes].flatMap((byte) => [byte >> 4, byte & 15]), 0];
  const data = Array.from({ length: room }, (_, at) => (at * 2 < nibbles.length ? (nibbles[at * 2]! << 4) | nibbles[at * 2 + 1]! : (at - nibbles.length / 2) % 2 ? 0x11 : 0xec));
  const each = room / blocks;
  const parts = Array.from({ length: blocks }, (_, at) => data.slice(at * each, (at + 1) * each));
  const inTurn = (of: number[][]) => of[0]!.flatMap((_, at) => of.map((part) => part[at]!));
  return [...inTurn(parts), ...inTurn(parts.map((part) => checksOf(part, check)))];
}

/** Multiplies in the field of 256 they are made in. */
function times(a: number, b: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) product = (product << 1) ^ ((product >> 7) * 0x11d) ^ (((b >> bit) & 1) * a);
  return product;
}

/** The bytes that correct a block: what is left of it over the polynomial of that many roots. */
function checksOf(data: number[], count: number): number[] {
  const divisor = [...Array<number>(count - 1).fill(0), 1];
  for (let root = 1, done = 0; done < count; done++, root = times(root, 2)) for (let at = 0; at < count; at++) divisor[at] = times(divisor[at]!, root) ^ (divisor[at + 1] ?? 0);
  const left = Array<number>(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ left.shift()!;
    left.push(0);
    for (let at = 0; at < count; at++) left[at]! ^= times(divisor[at]!, factor);
  }
  return left;
}

function draw(version: number, words: number[], mask: number): boolean[][] {
  const size = version * 4 + 17;
  const squares: (boolean | null)[][] = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null));
  const put = (x: number, y: number, dark: boolean) => {
    if (x >= 0 && y >= 0 && x < size && y < size) squares[y]![x] = dark;
  };
  // The lines that count its squares, under the marks it is found by.
  for (let at = 0; at < size; at++) {
    put(at, 6, at % 2 === 0);
    put(6, at, at % 2 === 0);
  }
  const mark = (cx: number, cy: number, reach: number) => {
    for (let dy = -reach; dy <= reach; dy++)
      for (let dx = -reach; dx <= reach; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        put(cx + dx, cy + dy, reach === 4 ? ring !== 2 && ring !== 4 : ring !== 1);
      }
  };
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) mark(x, y, 4);
  if (version > 1) mark(size - 7, size - 7, 2);
  drawFormat(put, size, mask);
  // In pairs of columns, from the right, up and down in turn.
  const bits = words.flatMap((word) => Array.from({ length: 8 }, (_, at) => ((word >> (7 - at)) & 1) as Bit));
  let [next, up] = [0, true];
  for (let right = size - 1; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let step = 0; step < size; step++) {
      const y = up ? size - 1 - step : step;
      for (const x of [right, right - 1]) if (squares[y]![x] === null) put(x, y, (bits[next++] === 1) !== MASKS[mask]!(x, y));
    }
  }
  return squares as boolean[][];
}

/** How much it corrects and how it was turned over, said twice around the marks. */
function drawFormat(put: (x: number, y: number, dark: boolean) => void, size: number, mask: number) {
  // 01 is the least correction.
  const said = (1 << 3) | mask;
  let left = said;
  for (let step = 0; step < 10; step++) left = (left << 1) ^ ((left >> 9) * 0x537);
  const bits = ((said << 10) | left) ^ 0x5412;
  for (let at = 0; at < 15; at++) {
    const dark = ((bits >> at) & 1) === 1;
    // One goes down and on to the left, by the first mark; the other is in two parts, by the other two.
    if (at < 8) put(8, at < 6 ? at : at + 1, dark);
    else put(at === 8 ? 7 : 14 - at, 8, dark);
    if (at < 8) put(size - 1 - at, 8, dark);
    else put(8, size - 15 + at, dark);
  }
  put(8, size - 8, true);
}

/** How hard it is to read: long runs, blocks of one colour, what looks like a mark, and more of one colour than of the other. */
function faults(code: boolean[][]): number {
  const lines = [...code, ...code.map((_, x) => code.map((row) => row[x]!))].map((line) => line.map(Number).join(""));
  let found = 0;
  for (const line of lines) {
    for (const [run] of line.matchAll(/0{5,}|1{5,}/g)) found += run.length - 2;
    found += 40 * [...line.matchAll(/(?=10111010000|00001011101)/g)].length;
  }
  for (let y = 1; y < code.length; y++) for (let x = 1; x < code.length; x++) if (code[y]![x] === code[y - 1]![x] && code[y]![x] === code[y]![x - 1] && code[y]![x] === code[y - 1]![x - 1]) found += 3;
  const dark = code.flat().filter(Boolean).length / code.length ** 2;
  return found + 10 * Math.floor(Math.abs(dark - 0.5) * 20);
}
