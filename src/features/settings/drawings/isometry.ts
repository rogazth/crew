/** A point: along the ground to the right, along it to the left, and up. Both come towards who looks. */
export type Spot = readonly [number, number, number];
/** A colour as its three sides have it: the one looking up, the one to the left, which is the front of things, and the one to the right. */
export type Tones = { up: string; front: string; side: string };

export const SLATE: Tones = { up: "#8490ae", front: "#5b6786", side: "#455070" };
export const BACK: Tones = { up: "#2f90ee", front: "#2583e2", side: "#155fb0" };
export const FRONT: Tones = { up: "#74c0ff", front: "#52abfa", side: "#2f86de" };
export const WHITE: Tones = { up: "#ffffff", front: "#ffffff", side: "#c9d4e6" };
export const PALE: Tones = { up: "#dbe1ee", front: "#b9c2d5", side: "#8f9ab2" };
export const GREEN: Tones = { up: "#74e0b3", front: "#35c188", side: "#178a5c" };
export const AMBER: Tones = { up: "#ffdc8a", front: "#fbb83a", side: "#d98a12" };
export const ORANGE: Tones = { up: "#ffc596", front: "#f59a52", side: "#cf6a22" };

/** How round the corners of a thing are, and those of what lies on it, a little in from its edge. */
export const ROUND = 11;
export const INNER = 6;

const COS = Math.cos(Math.PI / 6);
const near = (n: number) => Math.round(n * 100) / 100;
export const seen = ([x, y, z]: Spot): [number, number] => [(x - y) * COS, (x + y) / 2 - z];

/** What a flat drawing is put through to lie on a side: as wide as x and as high as z for the front, as x and y for what looks up. */
export const LIES = {
  front: ([x, y]: readonly [number, number]) => matrix(COS, 0.5, 0, 1, x, y),
  up: ([x, y]: readonly [number, number]) => matrix(COS, 0.5, -COS, 0.5, x, y),
};
export type Side = keyof typeof LIES;
const matrix = (...of: number[]) => `matrix(${of.map(near).join(" ")})`;

/** The three ways of a side: along it, down it, and out of it. */
const WAYS: Record<Side, readonly [Spot, Spot, Spot]> = {
  front: [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  up: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
};

const go = (from: Spot, ...by: (readonly [Spot, number])[]): Spot => by.reduce<Spot>(([x, y, z], [[a, b, c], n]) => [x + a * n, y + b * n, z + c * n], from);
const parts = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
/** The colour of a wall that looks that way: between those of the sides it is between. What turns away from one has nothing of it. */
function lit({ up, front, side }: Tones, looks: Spot): string {
  const [x, y, z] = looks.map((n) => Math.max(n, 0) ** 2) as unknown as Spot;
  const [a, b, c] = [parts(side), parts(front), parts(up)];
  return `rgb(${a.map((one, at) => Math.round((one * x + b[at]! * y + c[at]! * z) / (x + y + z))).join(" ")})`;
}

/** Around a cloud of points. */
function hull(points: [number, number][]): string {
  const sorted = [...points].sort(([a, b], [c, d]) => a - c || b - d);
  const half = (all: [number, number][]) => {
    const kept: [number, number][] = [];
    for (const p of all) {
      for (let [a, b] = kept.slice(-2); a && b && (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 0; [a, b] = kept.slice(-2)) kept.pop();
      kept.push(p);
    }
    return kept.slice(0, -1);
  };
  return `M${[...half(sorted), ...half(sorted.reverse())].map((p) => p.map(near).join(" ")).join("L")}Z`;
}

export type Block = {
  side: Side;
  /** Where its face starts, seen. */
  at: readonly [number, number];
  /** Around all of it. */
  around: string;
  /** From where to where its walls go, and their colours on the way: each looks another way as they turn a corner. */
  walls: { from: readonly [number, number]; to: readonly [number, number]; stops: { at: number; color: string }[] };
};

const TURN = 10;

/** A block whose face, which has round corners, is on that side; it goes `deep` behind it. */
export function block(side: Side, start: Spot, [wide, high, deep]: Spot, round: number, tones: Tones): Block {
  const [along, down, out] = WAYS[side];
  const corners = [
    [wide - round, round, -90],
    [wide - round, high - round, 0],
    [round, high - round, 90],
    [round, round, 180],
  ] as const;
  const edge = corners.flatMap(([x, y, from]) =>
    Array.from({ length: TURN + 1 }, (_, step) => {
      const angle = ((from + (90 * step) / TURN) * Math.PI) / 180;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      return { spot: go(start, [along, x + round * cos], [down, y + round * sin]), looks: go([0, 0, 0], [along, cos], [down, sin]) };
    }),
  );
  // The walls are the edge moved straight back, so across that way each place has one colour.
  const [bx, by] = seen(out);
  const far = Math.hypot(bx, by);
  const across = ([x, y]: readonly [number, number]) => (x * -by + y * bx) / far;
  const walls = edge
    .filter(({ looks: [x, y, z] }) => x + y + z > 0.001)
    .map(({ spot, looks }) => ({ at: across(seen(spot)), color: lit(tones, looks) }))
    .sort((a, b) => a.at - b.at);
  const [first, last] = [walls[0]!.at, walls.at(-1)!.at];
  const on = (n: number) => [near((-by * n) / far), near((bx * n) / far)] as const;
  return {
    side,
    at: seen(start),
    around: hull(edge.flatMap(({ spot }) => [seen(spot), seen(go(spot, [out, -deep]))])),
    walls: { from: on(first), to: on(last), stops: walls.map(({ at, color }) => ({ at: near((at - first) / (last - first)), color })) },
  };
}

/** A block with what it takes to draw it: its face is that wide and that high, and `round` at its corners. */
export type Shape = { of: Block; tones: Tones; wide: number; high: number; round: number };
export const shape = (side: Side, start: Spot, size: Spot, round: number, tones: Tones): Shape => ({ of: block(side, start, size, round, tones), tones, wide: size[0], high: size[1], round });
