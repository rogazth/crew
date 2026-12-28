import { Button } from "../../../kit/Button";
import { CopyButton } from "../../../kit/CopyButton";
import { useProviders } from "../../../state/providerAccounts";
import { FlowLine } from "../flow/FlowLine";
import { SecretForm } from "../flow/SecretForm";
import { flowSays } from "./words";

/** How a sign in to a provider goes, where it was asked for, with all that can be done about it. */
export function SignInState({ flowKey, name }: { flowKey: string; name: string }) {
  const flow = useProviders((state) => state.flows[flowKey]);
  const ways = useProviders((state) => state.ways);
  if (!flow || !ways) return null;
  const cancel = () => ways.leave(flowKey);
  if (flow.stage === "key") return <SecretForm label="API key" placeholder={`The key ${name} gave you`} problem={flow.problem} submit="Sign in" onGive={(value) => ways.giveKey(flowKey, value)} onCancel={cancel} />;
  if (flow.stage === "code") return <SecretForm open label="Code" placeholder={`The code ${name} shows you`} problem={flow.problem} submit="Sign in" onGive={(code) => ways.giveCode(flowKey, code)} onCancel={cancel} />;
  if (flow.stage === "failed")
    return (
      <FlowLine failed says={flowSays(flow)}>
        <Button small look="quiet" aria-label={`Cancel ${name}`} onClick={cancel}>
          Cancel
        </Button>
        <Button small aria-label={`Try ${name} again`} onClick={() => ways.tryAgain(flowKey)}>
          Try again
        </Button>
      </FlowLine>
    );
  const code = flow.stage === "waiting" && flow.userCode;
  return (
    <div className="flex flex-col gap-2">
      <FlowLine says={flowSays(flow)}>
        {flow.stage === "waiting" && (
          <>
            <Button small icon="external" onClick={() => ways.openAgain(flowKey)}>
              Open again
            </Button>
            {flow.takesCode && (
              <Button small onClick={() => ways.askCode(flowKey)}>
                Enter a code
              </Button>
            )}
          </>
        )}
        {flow.stage !== "landing" && (
          <Button small look="quiet" aria-label={`Cancel ${name}`} onClick={cancel}>
            Cancel
          </Button>
        )}
      </FlowLine>
      {code && (
        <span className="flex items-center gap-1.5 pl-6">
          Code <span className="font-medium tracking-wide text-t1 select-text">{code}</span>
          <CopyButton label="Copy the code" text={code} />
        </span>
      )}
    </div>
  );
}
