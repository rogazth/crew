import { CopyButton } from "../../../kit/CopyButton";
import { Field } from "../../../kit/Field";
import { FormField } from "../../../kit/Form";
import { Icon } from "../../../kit/Icon";
import { Spinner } from "../../../kit/Signal";
import { shownSteps, type Shown, type Trouble } from "../../../lib/addingMachine";
import { useAdding } from "../../../state/machineAdding";
import { Step } from "./Step";

/** What is done on it, as it is done. What stops it is said in the person's words, with what they can do. */
export function SetupStep({ onGo }: { onGo: () => void }) {
  const { steps, target, trouble } = useAdding();
  return (
    <Step words={trouble ? trouble.title : `Setting up ${target?.name ?? "it"}`} onGo={onGo}>
      {trouble ? (
        <Mending trouble={trouble} />
      ) : (
        <ol aria-label="What is being done" className="flex flex-col gap-1">
          {shownSteps(steps).map((step) => (
            <Line key={step.name} step={step} />
          ))}
        </ol>
      )}
    </Step>
  );
}

function Line({ step: { name, state, part } }: { step: Shown }) {
  const past = state === "done" || state === "there";
  return (
    <li aria-current={state === "doing" ? "step" : undefined} className={`flex h-8 items-center gap-2.5 transition-colors duration-200 ${state === "todo" ? "text-t3" : "text-t1"}`}>
      <span className="grid size-4 flex-none place-items-center">
        {state === "doing" ? <Spinner /> : past ? <Icon name="check" size={15} /> : <span className="size-1.5 rounded-full bg-faint" />}
      </span>
      {name}
      {state === "there" && <span className="text-label text-t3">There already</span>}
      {part !== null && <span className="text-label text-t3 tabular-nums">{Math.round(part * 100)}%</span>}
    </li>
  );
}

function Mending({ trouble: { todo, command, asks } }: { trouble: Trouble }) {
  const user = useAdding((state) => state.target?.user ?? "");
  const port = useAdding((state) => state.port);
  return (
    <div role="alert" className="flex flex-col gap-4">
      <p className="leading-5 text-pretty wrap-anywhere text-t2 select-text">{todo}</p>
      {command && (
        <div className="flex items-center gap-1 rounded-r2 bg-box py-1 pr-1 pl-2.5">
          <code className="min-w-0 flex-1 font-mono text-label wrap-anywhere text-t1 select-text">{command}</code>
          <CopyButton text={command} />
        </div>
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
