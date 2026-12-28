import { CommandLine } from "../../../kit/CommandLine";
import { Field } from "../../../kit/Field";
import { FormField } from "../../../kit/Form";
import { WaitLine } from "../../../kit/WaitLine";
import { doingNow, type Trouble } from "../../../lib/addingMachine";
import { useAdding } from "../../../state/machineAdding";
import { Step } from "./Step";

/** What is done on it, as it is done. What stops it is said in the person's words, with what they can do. */
export function SetupStep({ high, onGo }: { /** At least, in px. */ high: number; onGo: () => void }) {
  const { steps, trouble } = useAdding();
  return (
    <div style={{ minHeight: high }} className="flex flex-col">
      {trouble ? (
        <Step onGo={onGo}>
          <Mending trouble={trouble} />
        </Step>
      ) : (
        <div className="flex min-w-0 flex-1 items-center justify-center px-5">
          <WaitLine {...doingNow(steps)} />
        </div>
      )}
    </div>
  );
}

function Mending({ trouble: { todo, command, asks } }: { trouble: Trouble }) {
  const user = useAdding((state) => state.target?.user ?? "");
  const port = useAdding((state) => state.port);
  return (
    <div role="alert" className="flex flex-col gap-4">
      <p className="leading-5 text-pretty wrap-anywhere text-t2 select-text">{todo}</p>
      {command && (
        <CommandLine>{command}</CommandLine>
      )}
      {asks === "user" && (
        <FormField name="User">
          <Field placeholder="The one you sign in as there" value={user} onChange={(event) => useAdding.setState(({ target }) => ({ target: target && { ...target, user: event.target.value.trim() } }))} />
        </FormField>
      )}
      {asks === "port" && (
        <FormField name="Port">
          <Field inputMode="numeric" className="tabular-nums" value={port} onChange={(event) => useAdding.setState({ port: event.target.value.trim() })} />
        </FormField>
      )}
    </div>
  );
}
