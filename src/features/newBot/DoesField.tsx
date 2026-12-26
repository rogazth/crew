import { useRef } from "react";
import { TextField } from "../../kit/Field";
import { FormField } from "../../kit/Form";
import { Starts } from "../../kit/Starts";
import { STARTS, withStart } from "../../lib/newBot";

type DoesFieldProps = {
  does: string;
  locked: boolean;
  onType: (does: string) => void;
  onField: (field: HTMLTextAreaElement) => () => void;
};

/** What a bot does, in the person's words, and some to start from. */
export function DoesField({ does, locked, onType, onField }: DoesFieldProps) {
  const at = useRef<HTMLDivElement>(null);
  const start = (example: string) => {
    onType(withStart(does, example));
    // To change it, from its end.
    const field = at.current!.querySelector("textarea")!;
    field.focus();
    requestAnimationFrame(() => field.setSelectionRange(field.value.length, field.value.length));
  };
  return (
    <div ref={at} className="grid gap-3">
      <FormField name="What it does">
        <TextField
          ref={(field) => onField(field!)}
          className="min-h-18"
          placeholder="Keeps my customers’ orders in one list and tells me which ones are late"
          value={does}
          readOnly={locked}
          onChange={(event) => onType(event.target.value)}
        />
      </FormField>
      <Starts label="Examples" disabled={locked} lines={STARTS.map(({ name, does: example }) => ({ name, title: example, go: () => start(example) }))} />
    </div>
  );
}
