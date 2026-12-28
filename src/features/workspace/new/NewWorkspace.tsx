import { Suspense, useEffect, useState } from "react";
import { ahead, useAhead } from "../../../kit/ahead";
import { useWorkspaces } from "../../../state/workspaces";
import { openNewWorkspace, useMaking } from "./open";

const DIALOG = ahead(() => import("./NewWorkspaceDialog"));

/** The dialog a workspace is made in, over what one is doing. With none to be in, it is what there is to do. */
export function NewWorkspace() {
  const open = useMaking((state) => state.open);
  const none = useWorkspaces(({ status, list }) => status === "ready" && list.length === 0);
  // It is still seen as it goes.
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  useAhead(DIALOG);
  useEffect(() => {
    if (none) openNewWorkspace();
  }, [none]);
  return (
    seen && (
      <Suspense>
        <DIALOG.Part open={open} stays={none} />
      </Suspense>
    )
  );
}
