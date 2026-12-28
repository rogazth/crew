import { useEffect, useRef } from "react";
import { subviewOf, useSubviews } from "../../state/subviews";
import { folderIn } from "../../state/libraryPlace";
import type { TabSide } from "../../state/tabs";
import { partsOf, scopeOf, watchWorkspaceLibrary } from "../../state/workspaceLibrary";
import { DeleteFiles } from "./DeleteFiles";
import { FilePage } from "./FilePage";
import { Files } from "./Files";
import { FolderPage } from "./FolderPage";
import { OwnFolderPage } from "./OwnFolderPage";
import { pressInLibrary } from "./pressing";
import { takesFiles } from "./dropping";

/** Every file that went through a workspace's chats: all of them, those of one, or the file that is open. */
export default function Library({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const id = useSubviews((state) => subviewOf(state, workspaceId, "library").id);
  const within = useSubviews((state) => subviewOf(state, workspaceId, "library").within);
  const folder = folderIn(id) ?? folderIn(within);
  const scope = scopeOf(workspaceId, folder);
  useEffect(() => watchWorkspaceLibrary(scope), [scope]);
  // Files are let go on whatever page of it shows.
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => takesFiles(place.current!, scope), [scope]);
  const inFile = id !== null && folderIn(id) === null;
  const page = inFile ? (
    <FilePage key={id} scope={scope} side={side} fileKey={id} />
  ) : folder === null ? (
    <Files workspaceId={workspaceId} side={side} />
  ) : partsOf(scope).own !== null ? (
    <OwnFolderPage key={folder} scope={scope} side={side} />
  ) : (
    <FolderPage key={folder} workspaceId={workspaceId} side={side} folder={folder} />
  );
  return (
    <div ref={place} className="relative flex min-h-0 flex-1 flex-col" onKeyDown={(event) => pressInLibrary(event, scope)}>
      {page}
      <DeleteFiles workspaceId={workspaceId} />
    </div>
  );
}
