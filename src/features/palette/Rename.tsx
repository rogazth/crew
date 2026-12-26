import { useState, type KeyboardEvent } from "react";
import { Button } from "../../kit/Button";
import { failureText } from "../../lib/failure";
import { renameChat } from "../../state/paletteChat";
import { useSessions } from "../../state/sessions";
import { PaletteField } from "./PaletteField";
import { Problem } from "./Problem";

/** Another name for a chat, in the palette's own field. Escape goes back to the list. */
export function Rename({ id, onBack, onDone }: { id: string; onBack: () => void; onDone: () => void }) {
  const [was] = useState(() => useSessions.getState().rows[id]?.name ?? "");
  const [name, setName] = useState(was);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const ready = name.trim() !== "" && name.trim() !== was;

  const save = async () => {
    if (saving) return;
    if (!ready) return onBack();
    setSaving(true);
    setProblem(null);
    try {
      await renameChat(id, name.trim());
      onDone();
    } catch (failure) {
      setProblem(failureText(failure));
      setSaving(false);
    }
  };
  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") onBack();
    else if (event.key === "Enter") void save();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <>
      <PaletteField icon="edit" aria-label="New name" placeholder="Name" value={name} onFocus={(event) => event.target.select()} onChange={(event) => setName(event.target.value)} onKeyDown={press}>
        <Button look="main" small busy={saving} disabled={!ready} onClick={() => void save()}>
          Rename
        </Button>
      </PaletteField>
      {problem && <Problem>{problem}</Problem>}
    </>
  );
}
