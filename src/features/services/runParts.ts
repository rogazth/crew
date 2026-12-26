import type { IconName } from "../../kit/Icon";
import { isOn, isTurning, type Command, type Standing } from "../../lib/services";

export type RunHow = {
  standing: Standing;
  /** What its buttons say after what they do: the name of what runs, or where. */
  of: string;
  /** There are changes to it that are not saved: what would run it without them waits. */
  held?: boolean;
};

type RunPart = { icon: IconName; word: string; label: string; command: Command; disabled: boolean; turns: boolean };

/** What can be done to something that runs, in the order of its buttons, the same wherever it is shown. Stop, while it is up, is where Start is
 *  while it is not: the last. Before it, starting over, and going on if it is paused. */
export function runParts({ standing, of, held = false }: RunHow): RunPart[] {
  const part = (command: Command, word: string, icon: IconName, disabled = false, turns = false): RunPart => ({ icon, word, label: `${word} ${of}`, command, disabled, turns });
  if (!isOn(standing)) return [part("start", "Start", "play", held)];
  const stopping = standing === "stopping";
  return [
    ...(standing === "paused" ? [part("resume", "Resume", "play")] : []),
    part("restart", "Restart", "restart", held || stopping, isTurning(standing)),
    part("stop", "Stop", "stop", stopping),
  ];
}

/** They go by their place from the end: the last one is the same button, with the keys it has, whatever comes before it. */
export const fromEnd = (at: number, all: readonly unknown[]): number => all.length - at;
