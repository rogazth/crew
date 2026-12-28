import { FormButtons, FormLine } from "../../kit/Form";
import { Icon } from "../../kit/Icon";
import { Select } from "../../kit/Select";
import { ACCESS, accessOf } from "../../lib/access";
import { folderName } from "../../lib/newSession";
import type { Autonomy } from "../../lib/types";
import { machineIcon, useMachinesOf } from "../../state/machines";
import { useMachineFor } from "../../state/newRoutines";
import type { SessionStart } from "../../state/sessionRoutines";
import { useTreesOf } from "../../state/worktrees";
import { ModelField } from "./ModelField";

type SessionFieldsProps = { workspaceId: string; start: SessionStart; locked: boolean; onChange: (start: SessionStart) => void };

const MAIN = "";

/** What the sessions a routine makes run with, and where when there is more than one place. */
export function SessionFields({ workspaceId, start, locked, onChange }: SessionFieldsProps) {
  const machines = useMachinesOf(workspaceId);
  const envId = useMachineFor(workspaceId, start.envId);
  const trees = useTreesOf(workspaceId, envId) ?? [];
  const { worktree, choice } = start;
  // One that is no more is still where it was to run.
  const folders = worktree && !trees.some(({ path }) => path === worktree) ? [...trees, { path: worktree, name: folderName(worktree) }] : trees;
  return (
    <FormLine>
      <FormButtons name="Model">
        <ModelField envId={envId} choice={choice} locked={locked} onChoose={(choice) => onChange({ ...start, choice })} />
      </FormButtons>
      <FormButtons name="Permissions">
        <Select
          label="Permissions"
          className="flex-1"
          options={ACCESS.map(({ id, name, icon }) => ({ value: id as Autonomy, label: name, picture: <Icon name={icon} size={15} /> }))}
          value={accessOf(choice.autonomy).id as Autonomy}
          disabled={locked}
          onChange={(autonomy) => onChange({ ...start, choice: { ...choice, autonomy } })}
        />
      </FormButtons>
      {machines.length > 1 && (
        <FormButtons name="Machine">
          <Select
            label="Machine"
            className="flex-1"
            options={machines.map(({ id, name, off }) => ({ value: id, label: name, off, picture: <Icon name={machineIcon(id)} size={15} /> }))}
            value={envId}
            disabled={locked}
            onChange={(envId) => onChange({ ...start, envId, worktree: null })}
          />
        </FormButtons>
      )}
      {folders.length > 0 && (
        <FormButtons name="Folder">
          <Select
            label="Folder"
            className="flex-1"
            options={[
              { value: MAIN, label: "Main folder", picture: <Icon name="folder" size={15} /> },
              ...folders.map(({ path, name }) => ({ value: path, label: name, picture: <Icon name="worktree" size={15} /> })),
            ]}
            value={worktree ?? MAIN}
            disabled={locked}
            onChange={(path) => onChange({ ...start, worktree: path || null })}
          />
        </FormButtons>
      )}
    </FormLine>
  );
}
