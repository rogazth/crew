import type { Choice } from "../lib/models";
import { agentsOn, readInstalled, useAgents } from "./models";
import { pickWhere } from "./picks";

/** What can't be read holds nothing up. */
const KNOWN_MS = 1500;
export const soon = (work: Promise<unknown>) => Promise.race([work, new Promise((done) => setTimeout(done, KNOWN_MS))]);

/** What something new starts with on a machine, or `wanted` if that can be. Another when its provider is not there; null when none is. */
export async function pickOn(envId: string, wanted?: Choice) {
  const held = agentsOn(useAgents.getState(), envId).installed;
  const pick = pickWhere(held ?? (await readInstalled(envId)), wanted);
  // It may have been installed since.
  return held && pick?.provider !== pickWhere(null, wanted)?.provider ? pickWhere(await readInstalled(envId), wanted) : pick;
}
