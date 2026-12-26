import { Field, TextField } from "../../kit/Field";
import { Form, FormButtons, FormField, FormLine, FormSwitch } from "../../kit/Form";
import { Select, type Option } from "../../kit/Select";
import { readEnv, type ServiceForm } from "../../lib/services";

type ServiceFieldsProps = {
  isNew: boolean;
  form: ServiceForm;
  locked: boolean;
  /** Where it is made, when there is more than one machine to. */
  machine: { value: string; options: Option<string>[]; onChange: (envId: string) => void } | null;
  onType: (typed: Partial<ServiceForm>) => void;
};

export function ServiceFields({ isNew, form, locked, machine, onType }: ServiceFieldsProps) {
  const { line } = readEnv(form.env);
  return (
    <Form>
      <FormLine>
        <FormField name="Name">
          <Field autoFocus={isNew} placeholder="Preview site" maxLength={80} value={form.name} readOnly={locked} onChange={(event) => onType({ name: event.target.value })} />
        </FormField>
        <FormField name="Folder">
          <Field placeholder="Main folder" value={form.folder} readOnly={locked} onChange={(event) => onType({ folder: event.target.value })} />
        </FormField>
      </FormLine>
      <FormField name="Command">
        {/* Whole, however long; it is one line, so Enter does not break it. */}
        <TextField
          rows={1}
          className="font-mono text-label"
          placeholder="npm run dev"
          value={form.command}
          readOnly={locked}
          onKeyDown={(event) => event.key === "Enter" && !event.metaKey && !event.ctrlKey && event.preventDefault()}
          onChange={(event) => onType({ command: event.target.value })}
        />
      </FormField>
      <FormField name="Environment">
        {/* Many scroll in their place, cut in the middle of a line, so it shows there are more. */}
        <TextField rows={1} className="max-h-29 font-mono text-label" placeholder="PORT=3000" value={form.env} readOnly={locked} onChange={(event) => onType({ env: event.target.value })} />
        {/* The line being typed is not wrong yet. */}
        {line !== null && line < form.env.split("\n").length && (
          <span role="alert" className="text-small text-bad">
            Write line {line} as NAME=value
          </span>
        )}
      </FormField>
      {machine && (
        <FormLine>
          <FormButtons name="Machine">
            <Select label="Machine" className="flex-1" options={machine.options} value={machine.value} onChange={machine.onChange} />
          </FormButtons>
        </FormLine>
      )}
      <FormSwitch name="Restart on crash" on={form.restarts} disabled={locked} onChange={(restarts) => onType({ restarts })} />
    </Form>
  );
}
