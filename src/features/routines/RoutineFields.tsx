import type { ReactNode } from "react";
import { Field, TextField } from "../../kit/Field";
import { Form, FormButtons, FormField, FormLine } from "../../kit/Form";
import type { Plan } from "../../lib/schedule";
import { When } from "./When";

type Said = { name: string; prompt: string; plan: Plan };

type RoutineFieldsProps = {
  said: Said;
  /** Said beside its times, when they are by another clock than this one. */
  zone: string | null;
  /** It is being made: the keys go to its name. */
  fresh?: boolean;
  locked: boolean;
  /** Where it does its work, beside its name. */
  chat: ReactNode;
  /** What only some have. */
  children?: ReactNode;
  onType: (typed: Partial<Said>) => void;
};

/** What to do and when, whoever does it. */
export function RoutineFields({ said, zone, fresh = false, locked, chat, children, onType }: RoutineFieldsProps) {
  return (
    <Form>
      <FormLine>
        <FormField name="Name">
          <Field data-first={fresh || undefined} placeholder="Routine name" maxLength={80} value={said.name} readOnly={locked} onChange={(event) => onType({ name: event.target.value })} />
        </FormField>
        {chat}
      </FormLine>
      <FormField name="Instructions">
        <TextField className={`min-h-20 ${fresh ? "max-h-46 [scrollbar-width:none]" : ""}`} placeholder="What to do each time" value={said.prompt} readOnly={locked} onChange={(event) => onType({ prompt: event.target.value })} />
      </FormField>
      <FormButtons name="Schedule">
        <When plan={said.plan} zone={zone} locked={locked} onChange={(plan) => onType({ plan })} />
      </FormButtons>
      {children}
    </Form>
  );
}
