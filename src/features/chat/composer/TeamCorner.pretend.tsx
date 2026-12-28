import { LookCorner } from "../../../kit/LookCorner";
import type { Option } from "../../../kit/Select";
import { useSample } from "./teamLook";
import { showTeam, type TeamShown } from "./teams.pretend";

const TEAMS: Option<TeamShown>[] = [
  { value: "real", label: "Real" },
  { value: "three", label: "Three" },
  { value: "eight", label: "Eight" },
  { value: "working", label: "All working" },
];

/** To see the menu of the subagents with other teams, while it is open. It stands under the head of the window (mates.css): at its foot is the composer. */
export function TeamCorner({ sessionId }: { sessionId: string }) {
  const sample = useSample(sessionId);
  return <LookCorner options={TEAMS} value={(sample?.of ?? "real") as TeamShown} className="mates-look w-32" onChange={(team) => showTeam(sessionId, team)} />;
}
