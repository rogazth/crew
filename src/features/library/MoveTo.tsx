import { useState } from "react";
import { Dialog, DialogTitle } from "../../kit/Dialog";
import { FolderArt } from "../../kit/FolderArt";
import { NO_ASKS } from "../../kit/noAsks";
import { Note } from "../../kit/Note";
import { PickList, type Choice } from "../../kit/PickList";
import { namesOf } from "../../lib/carry";
import { canHold, folderKey, holderOf, nameOf, wrongName, type Folder } from "../../lib/libraryFolders";
import { hasWords } from "../../lib/memory";
import { libraryOf, type Entry } from "../../state/workspaceLibrary";

type MoveToProps = { open: boolean; workspaceId: string; onPick: (folder: string) => void; onClose: () => void };

const LOGO = { logo: <FolderArt size={18} /> };
const steps = (path: string) => path.replaceAll("/", " / ");

export function MoveFiles({ files, ...rest }: MoveToProps & { files: readonly Entry[] }) {
  // Where all of them are already is no place to move them to.
  const [first] = files;
  const there = first?.folder !== undefined && files.every(({ folder }) => folder !== undefined && folderKey(folder) === folderKey(first.folder!)) ? folderKey(first.folder) : null;
  return <MoveTo {...rest} what={namesOf(files.map(({ name }) => ({ name })))} can={({ key }) => key !== there} />;
}

export const MoveFolder = ({ folder, ...rest }: MoveToProps & { folder: Folder }) => (
  <MoveTo {...rest} what={nameOf(folder.path)} can={({ path }) => canHold(path, folder.path)} top={canHold("", folder.path)} />
);

/** The folders there are, to choose the one they go in, or a new one. */
function MoveTo({ open, workspaceId, what, can, top = false, onPick, onClose }: MoveToProps & { what: string; can: (folder: Folder) => boolean; /** It can go in none. */ top?: boolean }) {
  return (
    <Dialog open={open} label={`Move ${what} to`} width={440} tall={440} head={<DialogTitle>{`Move ${what} to`}</DialogTitle>} foot={null} onSubmit={() => {}} onLeave={onClose} asks={NO_ASKS} goesOn={() => false}>
      <div className="dialog-list flex h-90 flex-col px-5 pt-3 pb-3">
        <Pick
          workspaceId={workspaceId}
          can={can}
          top={top}
          onPick={(folder) => {
            onClose();
            onPick(folder);
          }}
        />
      </div>
    </Dialog>
  );
}

const NEW = "/new";
const TOP = "/";

function Pick({ workspaceId, can, top, onPick }: { workspaceId: string; can: (folder: Folder) => boolean; top: boolean; onPick: (folder: string) => void }) {
  const [query, setQuery] = useState("");
  const [naming, setNaming] = useState(false);
  const folders = libraryOf(workspaceId)?.folders ?? [];
  const name = query.trim();
  const wrong = name ? wrongName(folders, "", name) : null;
  const make: Choice = { id: NEW, icon: "folder-new", name: name && !wrong ? `New folder “${name}”` : "New folder" };
  const found = folders.filter((folder) => can(folder) && hasWords(folder.path, name));
  const listed: Choice[] = found.map(({ path }) => ({ id: path, icon: LOGO, name: nameOf(path), beside: steps(holderOf(path)) || null }));
  const choices = naming ? (name && !wrong ? [make] : []) : [...(top && !name ? [{ id: TOP, icon: "library", name: "Library" } as const] : []), ...listed, ...(name && wrong ? [] : [make])];
  const pick = (id: string) => {
    if (id === TOP) return onPick("");
    if (id !== NEW) return onPick(id);
    if (name) return onPick(name);
    setNaming(true);
  };
  return (
    <PickList label="Folders" hint={naming ? "Name of the new folder" : "Find a folder"} query={query} onQuery={setQuery} view={`${naming} ${name}`} choices={choices} onPick={pick}>
      {naming && wrong && <Note>{wrong}</Note>}
      {!naming && name && found.length === 0 && wrong && <Note>They are in that folder already</Note>}
    </PickList>
  );
}
