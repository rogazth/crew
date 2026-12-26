import type { Choice } from "../lib/models";
import { everyAccess, firstPick, lastPicked, lastPicks, pickOf, preferredAgent, withPick } from "../lib/newSession";
import type { Autonomy } from "../lib/types";
import { keptSetting } from "./keptSetting";

const PICKS = keptSetting(lastPicks);
const LAST = keptSetting(lastPicked);
const PREFERRED = keptSetting(preferredAgent);
const ACCESS = keptSetting(everyAccess);

/** What is kept of what was picked before. Settles once it is known. */
export const readPicks = () => Promise.all([PICKS, LAST, PREFERRED, ACCESS].map((setting) => setting.ready()));

/** The next new session starts with this one. Its permissions stay its own. */
export function rememberPick(choice: Choice) {
  void PICKS.change((picks) => withPick(picks, pickOf(choice)));
  void LAST.change(() => choice.provider);
}

/** What a new session starts with where those providers are. With `wanted`, that is what it asks for first. */
export function pickWhere(installed: readonly string[] | null, wanted?: Choice) {
  const picks = PICKS.now();
  if (!wanted) return firstPick({ picks, last: LAST.now(), preferred: PREFERRED.now(), installed });
  return firstPick({ picks: withPick(picks, pickOf(wanted)), last: wanted.provider, preferred: null, installed });
}

export const firstAccess = (): Autonomy => ACCESS.now() ?? "auto";
