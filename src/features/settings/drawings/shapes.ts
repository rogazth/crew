/** A thing's colour, the one of its edge, and the one of the light on it. */
export type Paint = { face: string; edge: string; light: string };
export const BLUE: Paint = { face: "#4ea2ff", edge: "#1c6fe6", light: "#b5dbff" };
export const VIOLET: Paint = { face: "#a897ff", edge: "#7460ea", light: "#ddd6ff" };
export const GREEN: Paint = { face: "#2fcb88", edge: "#13945d", light: "#a6f0cf" };
export const ORANGE: Paint = { face: "#ff8d4d", edge: "#e2601c", light: "#ffcfb0" };
export const YELLOW: Paint = { face: "#ffcf52", edge: "#f0a01f", light: "#fff0bd" };
export const PALE: Paint = { face: "#d9e0ee", edge: "#9ba8c2", light: "#ffffff" };

/** A box with round corners and full sides, its middle at 0. A corner starts and ends the way its sides go, so that none shows a bend. */
export function puff(wide: number, high: number, round: number, full = 2.5): string {
  const [x, y, far] = [wide / 2, high / 2, round * 0.62];
  const [along, down] = [(far * full) / (x - round), (far * full) / (y - round)];
  return [
    `M${-x + round} ${-y}Q0 ${-y - full} ${x - round} ${-y}`,
    `C${x - round + far} ${-y + along} ${x - down} ${-y + round - far} ${x} ${-y + round}Q${x + full} 0 ${x} ${y - round}`,
    `C${x - down} ${y - round + far} ${x - round + far} ${y - along} ${x - round} ${y}Q0 ${y + full} ${-x + round} ${y}`,
    `C${-x + round - far} ${y - along} ${-x + down} ${y - round + far} ${-x} ${y - round}Q${-x - full} 0 ${-x} ${-y + round}`,
    `C${-x + down} ${-y + round - far} ${-x + round - far} ${-y + along} ${-x + round} ${-y}Z`,
  ].join("");
}
export const disc = (r: number): string => `M${-r} 0a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;
