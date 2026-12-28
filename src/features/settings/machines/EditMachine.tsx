import { useState, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { Dialog, DialogFoot, DialogTitle } from "../../../kit/Dialog";
import { Field } from "../../../kit/Field";
import { Form, FormField } from "../../../kit/Form";
import { reachOf } from "../../../lib/addingMachine";
import { linkOf } from "../../../lib/client/registry";
import { failureText } from "../../../lib/failure";
import type { MachineNow } from "../../../state/machineList";
import { saveMachine } from "../../../state/machineWork";

type Typed = { name: string; ssh: string; user: string };

const formOf = ({ id, name }: MachineNow): Typed => {
  const link = linkOf(id);
  return { name, ssh: link?.ssh ?? link?.host ?? "", user: link?.user ?? "" };
};

/** What a machine is called, and how this computer gets to it. */
export function EditMachine({ open, machine, onDone }: { open: boolean; machine: MachineNow; onDone: () => void }) {
  const [typed, setTyped] = useState<Typed | null>(null);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const was = formOf(machine);
  const now = typed ?? was;
  const next = { name: now.name.trim(), ssh: now.ssh.trim(), user: now.user.trim() };
  const changed = JSON.stringify(next) !== JSON.stringify(was);
  const able = changed && next.name !== "" && (next.ssh === was.ssh || reachOf(next.ssh) !== null) && !next.user.startsWith("-");

  const shut = () => {
    setTyped(null);
    setAsking(false);
    setProblem(null);
    onDone();
  };
  const save = async () => {
    if (!able || saving) return;
    setSaving(true);
    setProblem(null);
    await saveMachine(machine.id, next).then(shut, (failure: unknown) => setProblem(failureText(failure)));
    setSaving(false);
  };
  const leave = () => (changed ? setAsking(true) : shut());
  const field = (key: keyof Typed, name: string, placeholder: string, more: { "data-first"?: true } = {}): ReactNode => (
    <FormField name={name}>
      <Field maxLength={200} placeholder={placeholder} value={now[key]} readOnly={saving} onChange={(event) => setTyped({ ...now, [key]: event.target.value })} {...more} />
    </FormField>
  );
  return (
    <Dialog
      open={open}
      label="Edit machine"
      width={440}
      tall={330}
      head={<DialogTitle>Edit machine</DialogTitle>}
      foot={
        <DialogFoot problem={problem} notice={null}>
          <Button small onClick={leave}>
            Cancel
          </Button>
          <Button small look="main" busy={saving} disabled={!able} onClick={() => void save()}>
            Save
          </Button>
        </DialogFoot>
      }
      onSubmit={() => void save()}
      onLeave={leave}
      asks={{ on: asking, question: "Discard changes?", onStay: () => setAsking(false), onDiscard: shut }}
      goesOn={() => false}
    >
      <form
        className="px-5 pt-4 pb-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Form>
          {field("name", "Name", "What you call it", { "data-first": true })}
          {field("ssh", "Address", "Its name or address for SSH")}
          {field("user", "User", "The one SSH uses for it")}
        </Form>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
