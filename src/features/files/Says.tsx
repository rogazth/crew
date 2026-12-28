import { Button } from "../../kit/Button";
import { FootLine } from "../../kit/FootLine";
import { IconButton } from "../../kit/IconButton";
import { isAsking, stopAskingFiles, useFileEdits } from "../../state/fileEdits";
import { closeTab, type TabSide } from "../../state/tabs";
import { shownOf, useShown, type Doc } from "./doc";

/** What is to be said over a file now: one thing, the most pressing. */
export function Says({ workspaceId, side, doc }: { workspaceId: string; side: TabSide; doc: Doc }) {
  const { key } = doc;
  const asking = useFileEdits((state) => isAsking(state, workspaceId, key));
  const { clash, failed, busy } = useShown((state) => shownOf(state, key));
  const tab = `file:${key}`;
  const back = () => (doc.cells ?? doc.view)?.focus();
  const stay = () => (stopAskingFiles(), back());
  if (asking)
    return (
      <FootLine icon="edit" text="Not saved" onEscape={stay}>
        {/* Closed again while it asks, it goes: that is what this does. */}
        <Button small look="quiet" onClick={() => closeTab(workspaceId, side, tab)}>
          <span className="text-bad">Discard</span>
        </Button>
        <Button small autoFocus onClick={stay}>
          Keep editing
        </Button>
      </FootLine>
    );
  if (clash)
    return (
      <FootLine bad={failed !== null} text={failed ?? (clash.is === "gone" ? "This file was deleted" : "This file was changed while you were editing")}>
        {clash.is === "changed" && (
          <Button small look="quiet" busy={busy} onClick={() => (doc.takeTheirs(), back())}>
            Load the new one
          </Button>
        )}
        <Button small busy={busy} onClick={() => (doc.keepMine(), back())}>
          Keep mine
        </Button>
      </FootLine>
    );
  if (failed)
    return (
      <FootLine bad text={failed} onEscape={() => doc.dismiss()}>
        <IconButton icon="x" label="Dismiss" onClick={() => (doc.dismiss(), back())} />
      </FootLine>
    );
  return null;
}
