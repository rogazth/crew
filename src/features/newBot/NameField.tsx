import type { KeyboardEvent } from "react";
import { Field } from "../../kit/Field";
import { FormField, Problem } from "../../kit/Form";

type NameFieldProps = {
  name: string;
  /** It can't be that. */
  wrong: boolean;
  /** Why, where no foot says it. */
  problem?: string | null;
  locked: boolean;
  onType: (name: string) => void;
  /** Enter. */
  onDone: () => void;
  onBlur?: () => void;
  /** Escape, while there is something to undo. */
  onUndo?: (() => void) | null;
};

/** What a bot is called, beside its face. */
export function NameField({ name, wrong, problem, locked, onType, onDone, onBlur, onUndo }: NameFieldProps) {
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
    <div className="grid gap-2">
      <FormField name="Name">
        <Field data-first maxLength={80} value={name} readOnly={locked} aria-invalid={wrong} onChange={(event) => onType(event.target.value)} onKeyDown={press} onBlur={onBlur} />
      </FormField>
      {problem && <Problem>{problem}</Problem>}
    </div>
  );
}
