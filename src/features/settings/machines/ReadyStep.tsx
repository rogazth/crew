import { Field } from "../../../kit/Field";
import { FormField } from "../../../kit/Form";
import { Mark } from "../../../kit/Mark";
import { providerName } from "../../../lib/models";
import { useAdding } from "../../../state/machineAdding";
import { Joined } from "./Joined";
import { Step } from "./Step";
import { TileOf } from "./TileOf";

/** It was added: what it is called, and what it can run. */
export function ReadyStep({ onGo }: { onGo: () => void }) {
  const { made, name, agents, ending, target } = useAdding();
  return (
    <Step words={`${made?.name ?? "It"} is ready`} art={<Joined middle={<TileOf os={target?.os ?? ""} size={60} />} but={made?.id} />} onGo={onGo}>
      <FormField name="Name">
        <Field maxLength={80} placeholder="What you call it" readOnly={ending} value={name} onChange={(event) => useAdding.setState({ name: event.target.value })} />
      </FormField>
      <div className="mt-5 flex flex-col gap-2">
        <span className="leading-5 font-medium text-t1">Agents</span>
        {agents.length > 0 ? (
          <ul aria-label="Agents" className="flex flex-wrap gap-x-4 gap-y-1.5">
            {agents.map((agent) => (
              <li key={agent} className="flex items-center gap-2 text-t2">
                <Mark provider={agent} />
                {providerName(agent)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-t2">None is installed on it</p>
        )}
      </div>
    </Step>
  );
}
