import { useEffect, useState } from "react";
import { AccessChip } from "../../kit/AccessChip";
import { ahead, useAhead } from "../../kit/ahead";
import { ModelChip } from "../../kit/ModelChip";
import { WherePicker } from "../../kit/WherePicker";
import type { Choice } from "../../lib/models";
import { machineIcon, useMachinesOf } from "../../state/machines";
import { agentProblemNow, agentsOn, readAgent, useAgents } from "../../state/models";

const MENU = ahead(() => import("./StartModels"));

type RunsWithProps = {
  workspaceId: string;
  envId: string;
  choice: Choice;
  onChoose: (change: (choice: Choice) => Choice) => void;
  /** Null for one that stays where it is. */
  onMachine: ((envId: string) => void) | null;
};

/** What a bot runs with, in one line: its model, what it may do without asking, and its machine where there are several. */
export function RunsWith({ workspaceId, envId, choice, onChoose, onMachine }: RunsWithProps) {
  const [open, setOpen] = useState<"model" | "access" | null>(null);
  const listed = useAgents((state) => agentsOn(state, envId).listed);
  const machines = useMachinesOf(workspaceId);
  const { provider } = choice;
  useAhead(MENU);
  useEffect(() => {
    readAgent(envId, provider);
    // Back from putting it right, as signing in to it.
    const look = () => void agentProblemNow(envId, provider);
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [envId, provider]);
  return (
    // What the first one says starts where the fields do.
    <div role="group" aria-label="Runs with" className="-mx-2 flex min-w-0 items-center gap-0.5">
      <ModelChip choice={choice} listed={listed} open={open === "model"} onOpen={(on) => setOpen(on ? "model" : null)} side="bottom" align="start">
        <MENU.Part envId={envId} choice={choice} onChoose={onChoose} onDone={() => setOpen(null)} />
      </ModelChip>
      <AccessChip value={choice.autonomy} open={open === "access"} onOpen={(on) => setOpen(on ? "access" : null)} onChange={(autonomy) => onChoose((held) => ({ ...held, autonomy }))} />
      {onMachine && machines.length > 1 && (
        <WherePicker label="Machine" now={envId} all={machines.map(({ id, name, off }) => ({ id, icon: machineIcon(id), name, off }))} onPick={onMachine} />
      )}
    </div>
  );
}
