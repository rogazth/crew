import { useState } from "react";
import { Button } from "../../../kit/Button";
import { Field } from "../../../kit/Field";
import { Spinner } from "../../../kit/Signal";
import { giveKey, leave, openPageAgain, tryAgain, useFlows } from "../../../state/connecting";
import { FLOW_WORDS } from "./words";

/** How a sign in goes, on the page of what it is to, with all that can be done about it. */
export function FlowState({ flowKey, name, again = true }: { flowKey: string; name: string; /** What it was asked with has its own way to ask again. */ again?: boolean }) {
  const flow = useFlows((flows) => flows[flowKey]);
  if (!flow) return null;
  if (flow.stage === "key") return <KeyForm flowKey={flowKey} name={name} problem={flow.problem} />;
  const failed = flow.stage === "failed";
  return (
    <div role={failed ? "alert" : "status"} className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
      {!failed && <Spinner />}
      <span className={`min-w-0 flex-1 wrap-anywhere select-text ${failed ? "text-bad" : "text-t2"}`}>{failed ? (flow.problem ?? FLOW_WORDS.failed) : FLOW_WORDS[flow.stage]}</span>
      {flow.stage === "waiting" && (
        <Button small icon="external" onClick={() => openPageAgain(flowKey)}>
          Open again
        </Button>
      )}
      {flow.stage === "waiting" && (
        <Button small look="quiet" onClick={() => leave(flowKey)}>
          Cancel
        </Button>
      )}
      {failed && again && (
        <Button small onClick={() => tryAgain(flowKey)}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** The key is only ever in this field: it goes with it. */
function KeyForm({ flowKey, name, problem }: { flowKey: string; name: string; problem: string | null }) {
  const [key, setKey] = useState("");
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!key.trim()) return;
        giveKey(flowKey, key);
        setKey("");
      }}
    >
      <label className="flex flex-col gap-2">
        <span className="leading-5 font-medium text-t1">Key</span>
        <span className="flex gap-2">
          <Field autoFocus type="password" aria-label="Key" placeholder={`The key ${name} gave you`} className="flex-1" value={key} onChange={(event) => setKey(event.target.value)} />
          <Button look="quiet" onClick={() => leave(flowKey)}>
            Cancel
          </Button>
          <Button type="submit" look="main" disabled={!key.trim()}>
            Connect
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
