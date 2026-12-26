import type { Block } from "../lib/blocks";

/** A piece of a transcript: its blocks, and the position of the first, counted from 1. `more`: there are older ones. */
export type Pages = { blocks: Block[]; fromPos: number; more: boolean };

/** The position of the last one. */
export const endOf = ({ blocks, fromPos }: Pages): number => fromPos + blocks.length - 1;
export const blockAt = ({ blocks, fromPos }: Pages, pos: number): Block | undefined => blocks[pos - fromPos];

/** Two pieces as one, if nothing is missing between them. Where both have a block, it is the second's, which is the newer. */
export function linked(first: Pages, second: Pages): Pages | null {
  if (first.fromPos >= second.fromPos) return second;
  if (endOf(first) < second.fromPos - 1) return null;
  return { ...first, blocks: [...first.blocks.slice(0, second.fromPos - first.fromPos), ...second.blocks] };
}

/**
 * The newest page over what was held: what the reader had opened before it stays, as long as the two touch. A transcript only grows at its
 * end, so a block keeps its position for good.
 */
export function joined(held: Pages, page: Pages): Pages {
  const before = page.fromPos - held.fromPos;
  const touches = held.blocks.length > 0 && before >= 0 && before <= held.blocks.length;
  if (!touches) return { ...page, blocks: page.blocks.map((block, at) => adopted(held.blocks[at + before], block)) };
  return {
    blocks: [...held.blocks.slice(0, before), ...page.blocks.map((block, at) => adopted(held.blocks[before + at], block))],
    fromPos: held.fromPos,
    more: before > 0 ? held.more : page.more,
  };
}

/**
 * A block read again. One that was heard live got an id of the window's own, and keeps it: with another it would be drawn as a new one.
 * One that says the same is the same object, and is not drawn at all.
 */
export function adopted(held: Block | undefined, block: Block): Block {
  if (!held || held.role !== block.role) return block;
  const next = { ...block, id: held.id };
  // Counted here and there, a few milliseconds apart: the one on screen stays.
  if (next.tool && next.tool.durationMs !== undefined && held.tool?.durationMs !== undefined) next.tool = { ...next.tool, durationMs: held.tool.durationMs };
  return words(held) === words(next) ? held : next;
}

/** The two clocks are not the same one, so when it was does not count. */
const words = ({ at: _, ...block }: Block) => JSON.stringify(block, sorted);
/** Its fields in one order, whoever wrote them. */
const sorted = (_: string, value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value;
