import { useId, type KeyboardEvent } from "react";
import { Field } from "../../kit/Field";
import { FormField } from "../../kit/Form";

type NameFieldProps = {
  name: string;
  /** Another bot has it. */
  taken: boolean;
  locked: boolean;
  onType: (name: string) => void;
  onEnter: () => void;
  /** Its field is there. The answer is called once it is not. */
  onField: (field: HTMLInputElement) => () => void;
};

/** What a bot is called. What is wrong with it is in the space under it, so the rest stays where it is. */
export function NameField({ name, taken, locked, onType, onEnter, onField }: NameFieldProps) {
  const problem = useId();
  const press = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onEnter();
  };
  return (
    <div className="relative">
      <FormField name="Name">
        <Field
          ref={(field) => onField(field!)}
          placeholder="Mail helper"
          maxLength={80}
          value={name}
          readOnly={locked}
          aria-invalid={taken}
          aria-describedby={taken ? problem : undefined}
          onChange={(event) => onType(event.target.value)}
          onKeyDown={press}
        />
      </FormField>
      {taken && (
        <span id={problem} role="alert" className="absolute top-full left-0 pt-[3px] text-small text-bad">
          There is already a bot with that name
        </span>
      )}
    </div>
  );
}
