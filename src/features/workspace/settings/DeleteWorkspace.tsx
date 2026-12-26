import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { Asking } from "../../../kit/Asking";
import { Button } from "../../../kit/Button";
import { PopCard } from "../../../kit/PopCard";
import { failureText } from "../../../lib/failure";
import { fileOf } from "../../../lib/paths";
import { closeWorkspaceTabs, unsavedOnlyIn, useFileEdits } from "../../../state/fileEdits";
import { closeSettings } from "../../../state/settings";
import { deleteWorkspace } from "../../../state/workspaces";
import { type } from "./edit";

/** Said by name while they are few. */
function lostIn(keys: readonly string[]): string {
  if (keys.length === 0) return "";
  const names = keys.map(fileOf);
  const files = names.length > 3 ? `${names.length} files` : new Intl.ListFormat("en").format(names);
  return ` What you wrote in ${files} and didn’t save is lost.`;
}

/** It can't be undone, so it asks, in the same place, and says what stays. */
export function DeleteWorkspace({ workspaceId, name }: { workspaceId: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const lost = useFileEdits(() => unsavedOnlyIn(workspaceId).join("\0")).split("\0").filter(Boolean);
  const remove = async () => {
    setBusy(true);
    try {
      await deleteWorkspace(workspaceId);
      // Only what the question named: anything else that was written stays kept.
      closeWorkspaceTabs(workspaceId, lost);
      type(null);
      closeSettings();
    } catch (failure) {
      setProblem(failureText(failure));
      setBusy(false);
    }
  };
  return (
    <div className="mt-6 flex">
      <Popover.Root onOpenChange={(open) => open && setProblem(undefined)}>
        <Popover.Trigger render={<Button icon="delete" />}>Delete workspace</Popover.Trigger>
        <PopCard label={`Delete ${name}?`}>
          <Asking question={`Delete “${name}”?`} fact={`Its chats and bots are deleted. Its files stay where they are.${lostIn(lost)}`} problem={problem}>
            <Popover.Close render={<Button small look="quiet" />}>Cancel</Popover.Close>
            <Button small busy={busy} onClick={() => void remove()}>
              <span className="text-bad">Delete</span>
            </Button>
          </Asking>
        </PopCard>
      </Popover.Root>
    </div>
  );
}
