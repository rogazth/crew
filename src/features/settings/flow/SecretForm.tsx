import { useState } from "react";
import { Button } from "../../../kit/Button";
import { Field } from "../../../kit/Field";

type SecretFormProps = {
  label: string;
  placeholder: string;
  /** Why the last one was not taken. */
  problem: string | null;
  /** What giving it does. */
  submit: string;
  /** It is good only once, and shown as it is typed. */
  open?: boolean;
  onGive: (value: string) => void;
  onCancel: () => void;
};

/** Asks for a key or a code. It is only ever in this field: it goes with it. */
export function SecretForm({ label, placeholder, problem, submit, open = false, onGive, onCancel }: SecretFormProps) {
  const [value, setValue] = useState("");
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!value.trim()) return;
        onGive(value);
        setValue("");
      }}
    >
      <label className="flex flex-col gap-2">
        <span className="leading-5 font-medium text-t1">{label}</span>
        <span className="flex gap-2">
          <Field autoFocus type={open ? "text" : "password"} aria-label={label} placeholder={placeholder} className="flex-1" value={value} onChange={(event) => setValue(event.target.value)} />
          <Button look="quiet" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" look="main" disabled={!value.trim()}>
            {submit}
          </Button>
        </span>
      </label>
      {problem && (
        <span role="alert" className="text-label text-bad">
          {problem}
        </span>
      )}
    </form>
  );
}
