import { useState } from "react";
import { MenuItem, MenuLine, MenuPopup } from "../kit/Menu";
import { RemoveQuestion } from "../kit/RemoveQuestion";
import { failureText } from "../lib/failure";
import { deleteChat, goesWith } from "../state/chatDelete";
import { useSessions } from "../state/sessions";
import { isUnread, markRead } from "../state/transcriptRead";

/** After the menu gave the keys back, or the field would lose them as it shows. */
const afterMenu = (then: () => void) => requestAnimationFrame(then);

/** `bare`: with no pictures, in a menu whose other lines have none. */
export function RenameChat({ bare = false, onRename }: { bare?: boolean; onRename: () => void }) {
  return (
    <MenuItem {...(!bare && { icon: "edit" })} onClick={() => afterMenu(onRename)}>
      Rename
    </MenuItem>
  );
}

export function ReadChat({ id, bare = false }: { id: string; bare?: boolean }) {
  const unread = useSessions((state) => isUnread(state.rows[id]));
  return (
    unread && (
      <MenuItem {...(!bare && { icon: "check" })} onClick={() => markRead([id])}>
        Mark as read
      </MenuItem>
    )
  );
}

export function DeleteChat({ bare = false, onAsk }: { bare?: boolean; onAsk: () => void }) {
  return (
    <MenuItem bad closeOnClick={false} {...(!bare && { icon: "delete" })} onClick={onAsk}>
      Delete
    </MenuItem>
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

/** What a right click on a chat of the sidebar opens, or a long press. */
export function ChatMenu({ id, onRename, onDone }: { id: string; onRename: () => void; onDone: () => void }) {
  const [asks, setAsks] = useState(false);
  const name = useSessions((state) => state.rows[id]?.name);
  return (
    <MenuPopup label={name} page={asks ? { name: "Delete", onBack: () => setAsks(false) } : undefined}>
      {asks ? (
        <DeleteQuestion id={id} onDone={onDone} />
      ) : (
        <>
          <RenameChat onRename={onRename} />
          <ReadChat id={id} />
          <MenuLine />
          <DeleteChat onAsk={() => setAsks(true)} />
        </>
      )}
    </MenuPopup>
  );
}
