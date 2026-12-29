import { useState } from "react";
import { MenuItem, MenuLine, MenuPopup } from "../kit/Menu";
import { RemoveQuestion } from "../kit/RemoveQuestion";
import { failureText } from "../lib/failure";
import { deleteChat, goesWith } from "../state/chatDelete";
import { useSessions } from "../state/sessions";
import { isUnread, markRead } from "../state/transcriptRead";

/** As it was when the menu opened: once read, the line does not go while the menu closes. */
export function ReadChat({ id }: { id: string }) {
  const [unread] = useState(() => isUnread(useSessions.getState().rows[id]));
  return (
    unread && (
      <MenuItem icon="check" onClick={() => markRead([id])}>
        Mark as read
      </MenuItem>
    )
  );
}

/** Asks before a chat is deleted, in the place of the menu's lines. */
export function DeleteQuestion({ id, onDone }: { id: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  // As it was asked: its name goes with it, and the menu is still closing.
  const [name] = useState(() => useSessions.getState().rows[id]?.name ?? "");
  const fact = useSessions((state) => goesWith(state.rows, id));
  const remove = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      await deleteChat(id);
      onDone();
    } catch (failure) {
      setProblem(failureText(failure));
      setBusy(false);
    }
  };
  return <RemoveQuestion of={name} fact={fact} problem={problem} busy={busy} onRemove={() => void remove()} />;
}

/** What a right click on a chat of the sidebar opens, or a long press. With nothing new in it there is only Delete, which is asked at once. */
export function ChatMenu({ id, onDone }: { id: string; onDone: () => void }) {
  const [unread] = useState(() => isUnread(useSessions.getState().rows[id]));
  const [asks, setAsks] = useState(!unread);
  const name = useSessions((state) => state.rows[id]?.name);
  return (
    <MenuPopup label={name} page={asks ? { name: "Delete", ...(unread && { onBack: () => setAsks(false) }) } : undefined}>
      {asks ? (
        <DeleteQuestion id={id} onDone={onDone} />
      ) : (
        <>
          <ReadChat id={id} />
          <MenuLine />
          <MenuItem bad icon="delete" closeOnClick={false} onClick={() => setAsks(true)}>
            Delete
          </MenuItem>
        </>
      )}
    </MenuPopup>
  );
}
