import { useEffect, useState } from "react";
import { Button } from "../../kit/Button";
import { Dialog, DialogTitle } from "../../kit/Dialog";
import { FolderArt } from "../../kit/FolderArt";
import { NO_ASKS } from "../../kit/noAsks";
import { Note } from "../../kit/Note";
import { PickList } from "../../kit/PickList";
import { cantGoInto, namesOf, type Carried } from "../../lib/carry";
import { foldersTo } from "../../lib/filePlace";
import { hasWords } from "../../lib/memory";
import { fileOf, folderOf } from "../../lib/paths";
import type { FileRoot } from "../../state/fileRoots";
import { foldersIn, readFolder, useFolders } from "../../state/folders";

type MoveInTreeProps = { open: boolean; root: FileRoot; /** What the tree starts in. */ base: string; things: readonly Carried[]; onPick: (folder: string) => void; onClose: () => void };

/** The folders of a tree, gone through one at a time, to choose the one things go in. */
export function MoveInTree({ open, things, onClose, ...rest }: MoveInTreeProps) {
  const what = namesOf(things);
  return (
    <Dialog open={open} label={`Move ${what} to`} width={440} tall={440} head={<DialogTitle>{`Move ${what} to`}</DialogTitle>} foot={null} onSubmit={() => {}} onLeave={onClose} asks={NO_ASKS} goesOn={() => false}>
      <div className="dialog-list flex h-90 flex-col px-5 pt-3 pb-3">
        <Pick things={things} onClose={onClose} {...rest} />
      </div>
    </Dialog>
  );
}

function Pick({ root, base, things, onPick, onClose }: Omit<MoveInTreeProps, "open">) {
  const [at, setAt] = useState(() => (things[0] ? folderOf(things[0].path) : base));
  const [query, setQuery] = useState("");
  const entries = useFolders((state) => foldersIn(state, root).listed[at]);
  useEffect(() => void readFolder(root, at), [root, at]);
  const go = (path: string) => {
    setQuery("");
    setAt(path);
  };
  // One goes neither into itself nor to where it is.
  const inside = (entries ?? []).filter(({ dir, path }) => dir && cantGoInto(things, { envId: root.envId, path }) !== "itself");
  const found = inside.filter(({ name }) => hasWords(name, query));
  const steps = [...new Set([base, ...foldersTo(base, at), at])];
  return (
    <PickList
      label="Folders"
      hint="Find a folder in here"
      query={query}
      onQuery={setQuery}
      view={`${at} ${query}`}
      choices={found.map(({ path, name }) => ({ id: path, name, icon: { logo: <FolderArt size={18} /> }, opens: true }))}
      onPick={go}
      onOpen={go}
      {...(at !== base && { onLeave: () => go(folderOf(at)) })}
      head={
        <div className="flex h-7 flex-none items-center gap-3">
          <nav aria-label="Path" className="-ml-1.5 flex min-w-0 flex-1 items-center">
            {steps.map((step, index) => (
              <span key={step} className="flex min-w-7 items-center last:shrink-[0.2]">
                {index > 0 && <span className="text-faint">/</span>}
                <button type="button" aria-current={step === at ? "location" : undefined} onClick={() => go(step)} className="h-7 min-w-0 truncate rounded-r2 px-1.5 text-t2 transition-colors duration-120 hover:text-t1 aria-[current]:font-medium aria-[current]:text-t1">
                  {fileOf(step)}
                </button>
              </span>
            ))}
          </nav>
          <Button
            small
            disabled={cantGoInto(things, { envId: root.envId, path: at }) !== null}
            onClick={() => {
              onClose();
              onPick(at);
            }}
          >
            Move here
          </Button>
        </div>
      }
    >
      {entries && found.length === 0 && <Note>{query ? `No folder called “${query}” here` : "No folders in here"}</Note>}
    </PickList>
  );
}
