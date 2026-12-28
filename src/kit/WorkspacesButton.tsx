import { Popover } from "@base-ui/react/popover";
import { placesSaid, type WorkspaceRow } from "../lib/workspaceRows";
import { GroupButton } from "./ButtonGroup";
import { Icon } from "./Icon";
import { PopCard } from "./PopCard";
import { WorkspacePicker } from "./WorkspacePicker";

type WorkspacesButtonProps = {
  /** What is used in them: whose account, which tool. */
  of: string;
  workspaces: readonly WorkspaceRow[];
  /** Where it is used now; null is in every one, those to come too. */
  chosen: readonly string[] | null;
  onPick: (id: string | null) => void;
};

/** Sets in which workspaces something is used, in the ButtonGroup of its row. It always says the same, so in every row it is as wide; where it is
 *  used now is in its tip. With one workspace there is nothing to set. */
export function WorkspacesButton({ of, workspaces, chosen, onPick }: WorkspacesButtonProps) {
  if (workspaces.length < 2) return null;
  const said = placesSaid(chosen, workspaces);
  return (
    <Popover.Root>
      <Popover.Trigger render={<GroupButton label={`Workspaces of ${of}: ${said}`} data-tip={said} />}>
        Workspaces
        <Icon name="chevron-down" size={13} className="text-t3" />
      </Popover.Trigger>
      <PopCard label={`Workspaces of ${of}`} align="end" className="w-64">
        <WorkspacePicker several all workspaces={workspaces} chosen={chosen} onPick={onPick} />
      </PopCard>
    </Popover.Root>
  );
}
