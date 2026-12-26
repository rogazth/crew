import { useShallow } from "zustand/shallow";
import { Field, TextField } from "../../kit/Field";
import { Form, FormButtons, FormField, FormLine } from "../../kit/Form";
import { Select } from "../../kit/Select";
import { envOfSession } from "../../lib/client/registry";
import { zoneSaid } from "../../lib/time";
import { BotFace } from "../../state/BotFace";
import { useRoutines, useRoutinesAsked, useZoneOf, type RoutineForm } from "../../state/routines";
import { useSessions } from "../../state/sessions";
import { When } from "./When";

type RoutineFieldsProps = {
  workspaceId: string;
  /** None while it is being made. */
  routineId: string | null;
  form: RoutineForm;
  locked: boolean;
  onType: (typed: Partial<RoutineForm>) => void;
};

export function RoutineFields({ workspaceId, routineId, form, locked, onType }: RoutineFieldsProps) {
  // It runs by the clock of its bot's machine.
  const zone = zoneSaid(useZoneOf(envOfSession(form.bot)));
  return (
    <Form>
      <FormLine>
        <FormField name="Name">
          <Field autoFocus={routineId === null} placeholder="Morning summary" maxLength={80} value={form.name} readOnly={locked} onChange={(event) => onType({ name: event.target.value })} />
        </FormField>
        <FormButtons name="Bot">
          <BotSelect workspaceId={workspaceId} routineId={routineId} value={form.bot} locked={locked} onChange={(bot) => onType({ bot })} />
        </FormButtons>
      </FormLine>
      <FormField name="Instructions">
        <TextField className="min-h-20" placeholder="What should it do each time?" value={form.prompt} readOnly={locked} onChange={(event) => onType({ prompt: event.target.value })} />
      </FormField>
      <FormButtons name="When">
        <When plan={form.plan} zone={zone} locked={locked} onChange={(plan) => onType({ plan })} />
      </FormButtons>
    </Form>
  );
}

/** A routine moves among the bots of its own machine, when that machine's Crew knows how. */
function BotSelect({ workspaceId, routineId, value, locked, onChange }: { workspaceId: string; routineId: string | null; value: string; locked: boolean; onChange: (bot: string) => void }) {
  const envId = useRoutines((state) => (routineId ? state.rows[routineId]?.envId : undefined));
  const fixed = useRoutinesAsked((state) => routineId !== null && state.runs[routineId]?.told === false);
  const bots = useSessions((state) => state.lists[workspaceId]?.bots) ?? [];
  const here = envId ? bots.filter((id) => envOfSession(id) === envId) : bots;
  const names = useSessions(useShallow((state) => here.map((id) => state.rows[id]?.name ?? "")));
  return (
    <Select
      label="Bot"
      className="flex-1"
      hint="This workspace has no bots"
      options={here.map((id, at) => ({ value: id, label: names[at]!, picture: <BotFace sessionId={id} size={18} /> }))}
      value={value}
      disabled={locked || fixed || here.length === 0}
      onChange={onChange}
    />
  );
}
