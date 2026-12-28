import { Button } from "../../../kit/Button";
import { giveKey, leave, openPageAgain, tryAgain, useFlows } from "../../../state/connecting";
import { FlowLine } from "../flow/FlowLine";
import { SecretForm } from "../flow/SecretForm";
import { FLOW_WORDS } from "./words";

/** How a sign in goes, on the page of what it is to, with all that can be done about it. */
export function FlowState({ flowKey, name, again = true }: { flowKey: string; name: string; /** What it was asked with has its own way to ask again. */ again?: boolean }) {
  const flow = useFlows((flows) => flows[flowKey]);
  if (!flow) return null;
  if (flow.stage === "key") return <SecretForm label="Key" placeholder={`The key ${name} gave you`} problem={flow.problem} submit="Connect" onGive={(value) => giveKey(flowKey, value)} onCancel={() => leave(flowKey)} />;
  const failed = flow.stage === "failed";
  return (
    <FlowLine says={failed ? (flow.problem ?? FLOW_WORDS.failed) : FLOW_WORDS[flow.stage]} failed={failed}>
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
    </FlowLine>
  );
}
