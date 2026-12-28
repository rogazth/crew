import { useState } from "react";
import { Button } from "../../kit/Button";
import { Dialog, DialogTitle } from "../../kit/Dialog";
import { NO_ASKS } from "../../kit/noAsks";
import { filesSaid } from "../../state/libraryFiling";
import { deleteAsked, useDeleting } from "./deleting";

/** Asked before files are deleted, wherever that was chosen from. */
export function DeleteFiles({ workspaceId }: { workspaceId: string }) {
  const now = useDeleting((state) => (state.now?.workspaceId === workspaceId ? state.now : null));
  // While it closes it still says what it asked.
  const [last, setLast] = useState(now);
  if (now && now !== last) setLast(now);
  if (!last) return null;
  const { files } = last;
  const what = files.length === 1 ? `“${files[0]!.name}”` : filesSaid(files);
  const lost = files.filter(({ original }) => !original);
  const facts = [
    lost.some(({ sessionId }) => sessionId !== null) && (files.length === 1 ? "It will not open from its chat either." : "They will not open from their chats either."),
    lost.length < files.length && "Files of your own stay where they are.",
  ].filter(Boolean);
  const close = () => useDeleting.setState({ now: null });
  const go = () => now && deleteAsked(now);
  return (
    <Dialog
      open={now !== null}
      label={`Delete ${what}`}
      width={400}
      tall={150}
      head={<DialogTitle>{`Delete ${what}?`}</DialogTitle>}
      foot={
        <footer className="flex flex-none justify-end gap-2 px-5 pt-3 pb-4">
          <Button look="quiet" data-first onClick={close}>
            Cancel
          </Button>
          <Button onClick={go}>
            <span className="text-bad">Delete</span>
          </Button>
        </footer>
      }
      onSubmit={go}
      onLeave={close}
      asks={NO_ASKS}
      goesOn={() => false}
    >
      {facts.length > 0 && <p className="px-5 pt-1.5">{facts.join(" ")}</p>}
    </Dialog>
  );
}
