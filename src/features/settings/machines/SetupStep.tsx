import { CopyButton } from "../../../kit/CopyButton";
import { Field } from "../../../kit/Field";
import { FormField } from "../../../kit/Form";
import { shownSteps, type Trouble } from "../../../lib/addingMachine";
import { useAdding } from "../../../state/machineAdding";
import { Doing } from "./Doing";
import { Joined } from "./Joined";
import { Step } from "./Step";
import { TileOf } from "./TileOf";

/** What is done on it, as it is done. What stops it is said in the person's words, with what they can do. */
export function SetupStep({ onGo }: { onGo: () => void }) {
  const { steps, target, trouble } = useAdding();
  return (
    <Step words={trouble ? trouble.title : `Setting up ${target?.name ?? "it"}`} art={!trouble && <Joined middle={<TileOf os={target?.os ?? ""} size={60} />} live />} onGo={onGo}>
      {trouble ? (
        <Mending trouble={trouble} />
      ) : (
        <Doing steps={shownSteps(steps)} />
      )}
    </Step>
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
