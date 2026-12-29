import { mateOf, type Block } from "../lib/blocks";

/**
 * The call each permission was asked for, by the permission's id, where the call came first: Claude writes it out, and then it is asked
 * whether it may run. The two are one thing on screen. The ones that ask first become the call themselves (`applyEvent`).
 * `alone`: a call that has a line of its own, whatever was asked.
 */
export function askedCalls(blocks: readonly Block[], alone: (call: Block) => boolean): Map<string, Block> {
  const calls = new Map<string, Block>();
  const taken = new Set<string>();
  blocks.forEach((ask, at) => {
    if (ask.role !== "approval" || mateOf(ask)) return;
    // Several calls written at once are asked for one by one, so there may be others in between.
    for (let back = at - 1; back >= 0; back -= 1) {
      const block = blocks[back]!;
      if (block.role === "user" || (block.role === "assistant" && block.text.trim() !== "")) return;
      if (block.tool?.name !== ask.approval?.name || block.tool?.title !== ask.text || taken.has(block.id) || alone(block)) continue;
      taken.add(block.id);
      calls.set(ask.id, block);
      return;
    }
  });
  return calls;
}
