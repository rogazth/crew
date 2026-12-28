import { Button } from "../../kit/Button";
import { Dialog, DialogTitle } from "../../kit/Dialog";
import { NO_ASKS } from "../../kit/noAsks";

type DeleteFolderProps = { open: boolean; name: string; files: number; onDelete: (withFiles: boolean) => void; onClose: () => void };

/** What happens to the files of a folder that goes. */
export function DeleteFolder({ open, name, files, onDelete, onClose }: DeleteFolderProps) {
  const go = (withFiles: boolean) => {
    onClose();
    onDelete(withFiles);
  };
  return (
    <Dialog
      open={open}
      label={`Delete ${name}`}
      width={400}
      tall={150}
      head={<DialogTitle>{`Delete “${name}”?`}</DialogTitle>}
      foot={
        <footer className="flex flex-none justify-end gap-2 px-5 pt-3 pb-4">
          <Button onClick={() => go(true)}>{files === 1 ? "Delete the file too" : "Delete the files too"}</Button>
          <Button look="main" data-first onClick={() => go(false)}>
            {files === 1 ? "Keep the file" : "Keep the files"}
          </Button>
        </footer>
      }
      onSubmit={() => go(false)}
      onLeave={onClose}
      asks={NO_ASKS}
      goesOn={() => false}
    >
      <p className="px-5 pt-1.5">{files === 1 ? "There is a file in it." : `There are ${files.toLocaleString("en-US")} files in it.`}</p>
    </Dialog>
  );
}
