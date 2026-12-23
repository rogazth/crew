// The machines a workspace is on, in its settings: how it is on each, taking it off one, and a menu to put it on
// another. Only with several; Home is on all of them.
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog, type Confirm } from "../chrome/ConfirmDialog";
import { EnvGlyph } from "../chrome/EnvBits";
import { Button } from "../chrome/kit";
import { MachineMenu } from "../chrome/MachineMenu";
import { Section } from "../chrome/SettingsSection";
import { centralName, useMachinesOf } from "../hooks/useMachinesOf";
import { useNow } from "../hooks/useNow";
import * as api from "../lib/api";
import { machineToTell } from "../lib/client/registry";
import { failureText } from "../lib/failure";
import { setUp, setupOf } from "../lib/machineSetup";
import type { Workspace } from "../lib/types";
import { SETTING_UP, addNote, blockedBy, machineLine, removeText, type WorkspaceMachine } from "../lib/workspaceMachines";

const TONES = { quiet: "text-text-muted", busy: "text-text-muted", problem: "text-danger" };

/** The machine itself is asked while it is on, so it starts at once; else the one that keeps the list, which tells it when it is back. */
async function putOn(workspaceId: string, machine: WorkspaceMachine): Promise<void> {
  if (machine.envId !== null && machine.state === "setup") {
    if (await setUp(workspaceId, machine.envId)) return;
    const failed = setupOf(workspaceId).failed;
    throw new Error(failed && failed.error !== "update" ? failed.error : `Update Crew on ${machine.name} first.`);
  }
  await tell(workspaceId, machine, true);
}

async function tell(workspaceId: string, machine: WorkspaceMachine, on: boolean): Promise<void> {
  const whom = machineToTell(machine.envId);
  if (!whom || !machine.node) throw new Error(`${centralName() ?? "The machine that keeps your workspaces"} is off. Try again when it’s back.`);
  await api.setWorkspaceMachine(workspaceId, machine.node, on, whom);
}

export function WorkspaceMachines({ workspace }: { workspace: Workspace }) {
  const now = useNow(60_000);
  const machines = useMachinesOf(workspace.id, now);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  if (machines.length < 2) return null;

  async function add(machine: WorkspaceMachine) {
    setBusy(machine.key);
    setProblem(null);
    try {
      await putOn(workspace.id, machine);
    } catch (error) {
      setProblem(failureText(error));
    } finally {
      setBusy(null);
    }
  }

  // One being set up is in the list from the click, as it will stay.
  const listed = machines.filter((machine) => machine.here || machine.key === busy);
  const rest = machines.filter((machine) => !listed.includes(machine));
  const only = machines.filter((machine) => machine.here).length === 1;

  return (
    <Section title="Machines">
      <ul aria-label="Machines" className="w-full rounded-xl bg-card px-4 [&>*+*]:border-t [&>*+*]:border-hairline">
        {listed.map((machine) => {
          const line = machine.here ? machineLine(machine) : SETTING_UP;
          const blocked = blockedBy(machine, machines, centralName());
          return (
            <li key={machine.key} data-workspace-machine={machine.name} className="flex min-h-14 items-center gap-3 py-2.5">
              <EnvGlyph remote={!machine.local} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px] font-medium" title={machine.name}>
                  {machine.name}
                </span>
                <span data-state className={`text-[12px] leading-4 ${TONES[line.tone]}`}>
                  {line.text}
                </span>
              </span>
              {machine.here && !only && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={blocked !== null}
                  title={blocked ?? undefined}
                  aria-label={`Remove from ${machine.name}`}
                  onClick={() => {
                    setProblem(null);
                    setConfirm({ ...removeText(workspace.name, machine.name), onConfirm: () => tell(workspace.id, machine, false) });
                  }}
                >
                  Remove
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {rest.length > 0 && (
        <div className="mt-2 flex">
          <MachineMenu
            align="start"
            choices={rest.map((machine) => ({
              key: machine.key,
              name: machine.name,
              local: machine.local,
              note: addNote(machine, centralName()),
              disabled: machine.state === "update" || blockedBy(machine, machines, centralName()) !== null,
            }))}
            onChoose={(key) => {
              const machine = rest.find((one) => one.key === key);
              if (machine) void add(machine);
            }}
            trigger={<Button size="sm" icon={PlusIcon} disabled={busy !== null} />}
          >
            Add machine
          </MachineMenu>
        </div>
      )}
      {problem && (
        <p data-error role="alert" className="mt-2 px-1 text-[12px] leading-4 text-danger">
          {problem}
        </p>
      )}
      <ConfirmDialog confirm={confirm} onAsk={setConfirm} onClose={() => setConfirm(null)} />
    </Section>
  );
}
