/** Where a part of a map is, all in the same units as the room it was given. */
export type Area = { x: number; y: number; width: number; height: number };

/** How far a row of areas is from squares, at its worst: 1 is a square. */
function worst(row: readonly number[], side: number): number {
  const sum = row.reduce((all, one) => all + one, 0);
  return Math.max(...row.map((one) => Math.max((side * side * one) / (sum * sum), (sum * sum) / (side * side * one))));
}

/** The values, none of them under a part of their whole: what would be too thin to be seen or touched is laid as the least that is not. */
export function atLeast(values: readonly number[], part: number): number[] {
  const least = values.reduce((sum, one) => sum + one, 0) * Math.min(part, 0.5 / values.length);
  return values.map((value) => Math.max(value, least));
}

/** A room cut in as many areas as there are values, each as large as its own and as near a square as it can be. They come from the most to the least,
 *  and are laid from the top left. (Bruls, Huizing and van Wijk, "Squarified treemaps".) */
export function areasOf(values: readonly number[], room: Area): Area[] {
  const whole = values.reduce((sum, one) => sum + one, 0);
  const areas: Area[] = [];
  let left = { ...room };
  let rest = values.map((value) => (whole > 0 ? (value / whole) * room.width * room.height : 0));
  while (rest.length > 0) {
    const side = Math.min(left.width, left.height);
    let many = 1;
    while (many < rest.length && worst(rest.slice(0, many + 1), side) <= worst(rest.slice(0, many), side)) many++;
    const row = rest.slice(0, many);
    const deep = side > 0 ? row.reduce((sum, one) => sum + one, 0) / side : 0;
    // Along the shorter side, so what is left is nearer a square.
    const down = left.width >= left.height;
    let from = down ? left.y : left.x;
    for (const one of row) {
      const long = deep > 0 ? one / deep : 0;
      areas.push(down ? { x: left.x, y: from, width: deep, height: long } : { x: from, y: left.y, width: long, height: deep });
      from += long;
    }
    left = down ? { ...left, x: left.x + deep, width: left.width - deep } : { ...left, y: left.y + deep, height: left.height - deep };
    rest = rest.slice(many);
  }
  return areas;
}
