/** What the arrows go through: tiles first, `cols` beside each other, and then rows. */
type Way = {
  /** How many there are, tiles and rows. */
  all: number;
  tiles: number;
  cols: number;
  /** The tile the keys were on last: from the rows they go back to it. */
  last: number;
};

/** Where an arrow goes from one of them, round at the ends. Null for a key that goes nowhere, which is the field's. */
export function walk(key: string, at: number, { all, tiles, cols, last }: Way): number | null {
  const onTile = at < tiles;
  if (key === "ArrowRight") return onTile ? (at + 1) % tiles : null;
  if (key === "ArrowLeft") return onTile ? (at + tiles - 1) % tiles : null;
  if (key === "ArrowDown") {
    if (!onTile) return at + 1 < all ? at + 1 : last;
    // Under it there may be a line of tiles that does not come so far.
    const below = Math.floor(at / cols) < Math.floor((tiles - 1) / cols);
    return below ? Math.min(at + cols, tiles - 1) : tiles % all;
  }
  if (key === "ArrowUp") {
    if (onTile) return at >= cols ? at - cols : all - 1;
    if (at === tiles && tiles > 0) return last;
    return at > 0 ? at - 1 : all - 1;
  }
  return null;
}
