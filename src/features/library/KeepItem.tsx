import { MenuItem } from "../../kit/Menu";
import { keepFiles, type Filed } from "../../state/libraryFiling";

type Kept = Filed & { kept?: boolean | undefined; folder?: string | undefined };

/** In a menu, what keeps files past their days, or lets go of them. */
export function KeepItem({ workspaceId, files, onDone }: { workspaceId: string; files: readonly Kept[]; onDone?: () => void }) {
  // Those in a folder are kept by that.
  const loose = files.filter(({ folder }) => folder === undefined);
  const keep = loose.some(({ kept }) => !kept);
  if (loose.length === 0) {
    return (
      <MenuItem icon="keep" disabled>
        Kept while in a folder
      </MenuItem>
    );
  }
  return (
    <MenuItem icon={keep ? "keep" : "keep-off"} onClick={() => void keepFiles(workspaceId, loose, keep).then(onDone)}>
      {keep ? "Keep forever" : "Don’t keep forever"}
    </MenuItem>
  );
}
