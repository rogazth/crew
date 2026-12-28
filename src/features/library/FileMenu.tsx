import { MenuHead, MenuItem, MenuLine } from "../../kit/Menu";
import { useMedia } from "../../kit/useMedia";
import { nameOf } from "../../lib/libraryFolders";
import { PHONE } from "../../lib/media";
import { openFileOn } from "../../state/fileTabs";
import { moveFiles } from "../../state/libraryFiling";
import type { TabSide } from "../../state/tabs";
import { goToFile, type Entry } from "../../state/workspaceLibrary";
import { DownloadItem } from "../files/DownloadItem";
import { canCarry, thingOf } from "./choosing";
import { askToDelete } from "./deleting";
import { KeepItem } from "./KeepItem";
import { changes, keeps, opens } from "./offers";

type FileItemsProps = {
  workspaceId: string;
  scope: string;
  side: TabSide;
  files: readonly Entry[];
  onMove: () => void;
  /** For a page of the file itself, which stays on it or leaves. */
  onTakenOut?: () => void;
  onDeleted?: () => void;
};

/** What is done to a file, or to all that are chosen. */
export function FileItems({ workspaceId, scope, side, files, onMove, onTakenOut, onDeleted }: FileItemsProps) {
  // It has one side.
  const phone = useMedia(PHONE);
  const [file] = files;
  if (!file) return null;
  const inside = files.filter(({ folder }) => folder !== undefined);
  const there = files.filter(canCarry);
  const own = files.every(({ original }) => original);
  return (
    <>
      {files.length > 1 ? (
        <MenuHead>{files.length} files</MenuHead>
      ) : (
        <>
          {file.sessionId && (
            <MenuItem icon="message" onClick={() => void goToFile(workspaceId, file)}>
              Go to chat
            </MenuItem>
          )}
          {!phone && opens(file) && (
            <MenuItem icon="panel" onClick={() => openFileOn(workspaceId, file, side === "middle" ? "right" : "middle")}>
              Open beside
            </MenuItem>
          )}
          <MenuItem icon="copy" onClick={() => void navigator.clipboard.writeText(file.path)}>
            Copy path
          </MenuItem>
        </>
      )}
      <DownloadItem things={there.map(thingOf)} />
      {!changes(scope, files) && keeps(files) && (
        <>
          <MenuLine />
          <KeepItem workspaceId={workspaceId} files={files} />
        </>
      )}
      {changes(scope, files) && (
        <>
          {(files.length === 1 || there.length > 0) && <MenuLine />}
          <MenuItem icon="folder-into" onClick={onMove}>
            Move to…
          </MenuItem>
          {inside.length > 0 && (
            <MenuItem
              icon="folder-out"
              onClick={() => {
                onTakenOut?.();
                void moveFiles(workspaceId, inside, null, inside[0]!.folder);
              }}
            >
              {inside.every(({ folder }) => folder === inside[0]!.folder) ? `Take out of ${nameOf(inside[0]!.folder!)}` : "Take out of their folders"}
            </MenuItem>
          )}
          <KeepItem workspaceId={workspaceId} files={files} />
          <MenuLine />
          <MenuItem icon="delete" onClick={() => askToDelete({ workspaceId, files, onDeleted })}>
            {own ? "Take off the Library" : "Delete"}
          </MenuItem>
        </>
      )}
    </>
  );
}
