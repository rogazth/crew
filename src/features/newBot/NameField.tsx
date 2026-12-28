import type { KeyboardEvent } from "react";
import { Field } from "../../kit/Field";
import { FormField } from "../../kit/Form";

type NameFieldProps = {
  name: string;
  /** It can't be that, and the foot says why. */
  wrong: boolean;
  locked: boolean;
  onType: (name: string) => void;
  /** Enter. */
  onDone: () => void;
  onBlur?: () => void;
  /** Escape, while there is something to undo. */
  onUndo?: (() => void) | null;
};

/** What a bot is called, beside its face. */
export function NameField({ name, wrong, locked, onType, onDone, onBlur, onUndo }: NameFieldProps) {
  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return;
    if (event.key === "Enter") onDone();
    else if (event.key === "Escape" && onUndo) {
      onUndo();
      event.stopPropagation();
    } else return;
    event.preventDefault();
  };
  return (
    <FormField name="Name">
      <Field data-first maxLength={80} value={name} readOnly={locked} aria-invalid={wrong} onChange={(event) => onType(event.target.value)} onKeyDown={press} onBlur={onBlur} />
    </FormField>
  );
}
