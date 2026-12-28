import { useState } from "react";
import { MenuItem, MenuLine } from "../../kit/Menu";
import type { LibrarySource } from "../../lib/libraryContract";
import type { Folder } from "../../lib/libraryFolders";
import { nameOf } from "../../lib/libraryFolders";
import { deleteFolder, moveFolder } from "../../state/libraryFiling";
import { useSessions } from "../../state/sessions";
import { openSession } from "../../state/tabs";
import { DeleteFolder } from "./DeleteFolder";
import { MoveFolder } from "./MoveTo";
import { hasSourceMenu } from "./offers";

/** What is asked of a folder in a dialog, from its menu. */
export type FolderAsk = { what: "move" | "delete"; folder: Folder };

type FolderItemsProps = { workspaceId: string; folder: Folder; /** Its machine can't be asked now: it says what it does, and does none of it. */ off: boolean; onRename: () => void; onAsk: (what: FolderAsk["what"]) => void };

/** What is done to a folder of the person's: from its card, and from its page. */
export function FolderItems({ workspaceId, folder, off, onRename, onAsk }: FolderItemsProps) {
  return (
    <>
      <MenuItem icon="edit" disabled={off} onClick={() => requestAnimationFrame(onRename)}>
        Rename
      </MenuItem>
      <MenuItem icon="folder-into" disabled={off} onClick={() => onAsk("move")}>
        Move to…
      </MenuItem>
      <MenuLine />
      {/* An empty one has nothing to be asked about. */}
      <MenuItem icon="delete" disabled={off} onClick={() => (folder.files === 0 ? void deleteFolder(workspaceId, folder, false) : onAsk("delete"))}>
        Delete
      </MenuItem>
    </>
  );
}

/** What is done to a folder that fills itself: the person's takes files, and a bot's or a chat's leads to it while it is still here. */
export function SourceItems({ workspaceId, source, off, onAdd }: { workspaceId: string; source: LibrarySource; off: boolean; onAdd: () => void }) {
  const has = useSessions((state) => hasSourceMenu(source.id, state.rows));
  if (!has) return null;
  if (source.id === "you")
    return (
      <MenuItem icon="plus" disabled={off} onClick={onAdd}>
        Add files
      </MenuItem>
    );
  return (
    <MenuItem icon="message" onClick={() => openSession(workspaceId, source.id)}>
      Go to chat
    </MenuItem>
  );
}

export function FolderAsks({ workspaceId, asks, onClose }: { workspaceId: string; asks: FolderAsk | null; onClose: () => void }) {
  // While it closes it still says what it asked.
  const [last, setLast] = useState(asks);
  if (asks && asks !== last) setLast(asks);
  if (!last) return null;
  const { folder } = last;
  return (
    <>
      <MoveFolder open={asks?.what === "move"} workspaceId={workspaceId} folder={folder} onPick={(to) => void moveFolder(workspaceId, folder, to)} onClose={onClose} />
      <DeleteFolder open={asks?.what === "delete"} name={nameOf(folder.path)} files={folder.files} onDelete={(withFiles) => void deleteFolder(workspaceId, folder, withFiles)} onClose={onClose} />
    </>
  );
}
