import { FolderNaming } from "../kit/FolderNaming";
import { failureText } from "../lib/failure";
import { renameChat } from "../state/paletteChat";
import { useSessions } from "../state/sessions";

/** A chat's name while it is typed, in the place where it is read. */
export function ChatNaming({ id, onLeave }: { id: string; onLeave: () => void }) {
  const name = useSessions((state) => state.rows[id]?.name ?? "");
  return (
    <FolderNaming
      look="line"
      label="Name of the chat"
      placeholder="Name"
      name={name}
      wrong={() => null}
      onSave={(next) => renameChat(id, next).then(() => null, failureText)}
      onLeave={onLeave}
    />
  );
}
