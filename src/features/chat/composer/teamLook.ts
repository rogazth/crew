import type { ComponentType } from "react";
import { create } from "zustand";
import { DESIGNS, PRETENDS } from "../../../lib/pretend";
import type { Session } from "../../../lib/types";
import { useSessions } from "../../../state/sessions";

/** A team that is only looked at, in the place of a chat's own. */
export type Sample = { chat: string; of: string; rows: Readonly<Record<string, Session>> };

type TeamLook = {
  /** What the deck opens, in the place of SubagentsSheet. */
  Menu: ComponentType<{ ids: readonly string[] }> | null;
  /** Where that is chosen. */
  Corner: ComponentType<{ sessionId: string }> | null;
  sample: Sample | null;
};

/** The menu of a chat's subagents that is to come. All of it is null in a release, which has SubagentsSheet. Once it is approved this goes, with
 *  the files named `.pretend` beside it, and that menu takes the place of SubagentsSheet. */
export const useTeamLook = create<TeamLook>()(() => ({ Menu: null, Corner: null, sample: null }));

if (DESIGNS) void import("./teamLook.pretend").then(({ begin }) => begin());
// Other teams are made up.
if (PRETENDS) void import("./TeamCorner.pretend").then(({ TeamCorner }) => useTeamLook.setState({ Corner: TeamCorner }));

/** The team looked at in a chat, if it is not its own. */
export const useSample = (chat: string): Sample | null => useTeamLook(({ sample }) => (sample?.chat === chat ? sample : null));

/** Something of a subagent's row, of a team looked at too. */
export function useMateRow<T>(id: string, pick: (row: Session | undefined) => T): T {
  const looked = useTeamLook(({ sample }) => sample?.rows[id]);
  return useSessions(({ rows }) => pick(looked ?? rows[id]));
}
