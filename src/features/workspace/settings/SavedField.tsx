import { useState, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { EditFoot } from "../../../kit/EditFoot";
import { FormField } from "../../../kit/Form";
import { failureText } from "../../../lib/failure";
import { leaving, type, useEdit } from "./edit";

type SavedFieldProps = {
  of: "name" | "description";
  name: string;
  /** What it is now. */
  saved: string;
  /** It can't be left empty. */
  needed?: boolean;
  onSave: (text: string) => Promise<unknown>;
  children: (field: { value: string; onChange: (event: { target: { value: string } }) => void }) => ReactNode;
};

/** Something of a workspace that is typed, with its Save under it. What is not saved is asked about on every way out. */
export function SavedField({ of, name, saved, needed = false, onSave, children }: SavedFieldProps) {
  const typed = useEdit((state) => (state.typed?.of === of ? state.typed : null));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const was = typed?.was ?? saved;
  const now = typed?.now ?? was;
  const text = now.trim();
  const changed = text !== was.trim();
  const able = changed && !(needed && !text);
  const save = async () => {
    if (!able || saving) return;
    setSaving(true);
    try {
      await onSave(text);
      type(null);
    } catch (failure) {
      setProblem(failureText(failure));
    }
    setSaving(false);
  };
  return (
    <div
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        if (!(event.metaKey || event.ctrlKey || event.target instanceof HTMLInputElement)) return;
        event.preventDefault();
        void save();
      }}
    >
      <FormField name={name}>
        {children({
          value: now,
          onChange: ({ target }) => {
            setProblem(undefined);
            type({ of, was, now: target.value });
          },
        })}
      </FormField>
      <EditFoot stays={changed} problem={problem} notice={null} asking={false}>
        {changed && (
          <Button look="quiet" onClick={() => void leaving(() => type(null))}>
            Cancel
          </Button>
        )}
        <Button look={changed ? "main" : "raised"} busy={saving} disabled={!able} onClick={() => void save()}>
          Save
        </Button>
      </EditFoot>
    </div>
  );
}
