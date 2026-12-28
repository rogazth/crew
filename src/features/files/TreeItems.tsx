import { MenuHead, MenuItem, MenuLine } from "../../kit/Menu";
import type { Carried } from "../../lib/carry";
import { namesOf } from "../../lib/carry";

type TreeItemsProps = {
  /** Those it is of; none, it is of the folder all of them are in. */
  things: readonly Carried[];
  /** Its machine moves and deletes files. */
  moves: boolean;
  onNew: () => void;
  onRename: () => void;
  onMove: () => void;
  onDelete: () => void;
};

/** What is done to a row of the tree, or to all that are chosen. */
export function TreeItems({ things, moves, onNew, onRename, onMove, onDelete }: TreeItemsProps) {
  const [thing] = things;
  if (!thing)
    return (
      <MenuItem icon="folder-new" onClick={onNew}>
        New folder
      </MenuItem>
    );
  return (
    <>
      {things.length > 1 ? (
        <MenuHead>{namesOf(things)}</MenuHead>
      ) : (
        <>
          <MenuItem icon="folder-new" onClick={onNew}>
            New folder
          </MenuItem>
          <MenuItem icon="copy" onClick={() => void navigator.clipboard.writeText(thing.path)}>
            Copy path
          </MenuItem>
        </>
      )}
      {moves && (
        <>
          {things.length === 1 && (
            <>
              <MenuLine />
              <MenuItem icon="edit" onClick={onRename}>
                Rename
              </MenuItem>
            </>
          )}
          <MenuItem icon="folder-into" onClick={onMove}>
            Move to…
          </MenuItem>
          <MenuLine />
          <MenuItem icon="delete" onClick={onDelete}>
            Delete
          </MenuItem>
        </>
      )}
    </>
  );
}
