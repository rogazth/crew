import { useEffect } from "react";
import { AskFirst } from "../../../kit/AskFirst";
import { Button } from "../../../kit/Button";
import { Card, CardRow } from "../../../kit/Card";
import { CopyButton } from "../../../kit/CopyButton";
import { FormSwitch } from "../../../kit/Form";
import { Mark } from "../../../kit/Mark";
import { Page, PageHead, PagePart } from "../../../kit/Page";
import { Spinner } from "../../../kit/Signal";
import { isClaudeAi, isOff, isOffOutside, isOnInCrew, whereOf, type Copy } from "../../../lib/agentConnectors";
import { providerName } from "../../../lib/models";
import { agentChoices, connectorsNow, copyKey, leaveCopy, openClaudeAi, openCopyPageAgain, removeCopy, signInCopy, tryCopy, turnAgentConnector, useAgentConnectors, type Doing } from "../../../state/agentConnectors";
import { machineName } from "../../../state/machines";
import { goInSettings } from "../../../state/settings";
import { ConnectorLogo } from "./ConnectorLogo";
import { Facts } from "./Facts";
import { back } from "./inside";

/** One the agents bring from their own setup: whether Crew uses it, and every place that has it. */
export function AgentConnectorPage({ id }: { id: string }) {
  const copies = useAgentConnectors((state) => state.copies);
  const known = useAgentConnectors((state) => state.known);
  const ready = useAgentConnectors((state) => state.ready);
  const choices = agentChoices.useValue();
  const one = connectorsNow({ copies, known }).find(({ key }) => key === id);
  const gone = ready && !one;
  useEffect(() => {
    if (gone) goInSettings(null);
  }, [gone]);
  if (!one) return null;
  const on = isOnInCrew(one, choices);
  const several = new Set(one.copies.map(({ envId }) => envId)).size > 1;
  const wheres = [...new Set(one.copies.map(whereOf).filter(Boolean))];
  return (
    <Page label={one.name} lands>
      <PageHead title={one.name} picture={<ConnectorLogo name={one.name} logo={one.registry?.iconUrl ?? null} />} back={back()} />
      {one.registry?.description && <p className="mt-2 leading-5 text-pretty wrap-anywhere text-t2 select-text">{one.registry.description}</p>}
      <div className="mt-6 grid gap-2">
        <FormSwitch name="Use it in Crew" on={on} onChange={(next) => turnAgentConnector(one, next)} />
        {/* That one is not only Crew's to turn off. */}
        {one.copies.some(isOffOutside) && <p className="text-label text-t3">Off, it is off in {providerName(one.copies.find(isOffOutside)!.provider)} outside Crew too</p>}
      </div>
      <PagePart name="Set up in">
        <Card role="list">
          {one.copies.map((copy) => (
            <CopyRow key={copyKey(copy)} copy={copy} name={one.name} machine={several || machineName(copy.envId) !== machineName("local") ? machineName(copy.envId) : null} />
          ))}
        </Card>
      </PagePart>
      <Facts facts={wheres.map((where) => [one.copies.some((copy) => whereOf(copy) === where && copy.transport === "stdio") ? "Command" : "Address", where] as const)} />
    </Page>
  );
}

const DOING: Partial<Record<Doing["stage"], string>> = { opening: "Opening its page", waiting: "Finish in your browser", landing: "Connecting", looking: "Trying again", removing: "Removing" };

function stateOf(copy: Copy, doing: Doing | undefined): { said: string | null; bad: boolean } {
  if (doing?.stage === "failed") return { said: doing.problem, bad: true };
  if (doing?.stage === "command") return { said: "Run this in a terminal to sign in", bad: false };
  if (doing) return { said: DOING[doing.stage] ?? null, bad: false };
  if (copy.offInCrew) return { said: null, bad: false };
  if (copy.state === "disabled") return { said: `Turned off in ${providerName(copy.provider)}`, bad: false };
  if (copy.state === "needs_auth") return { said: copy.canSignIn || isClaudeAi(copy) ? "Signed out" : `Signed out. Sign in from ${providerName(copy.provider)}`, bad: false };
  if (copy.state === "failed") return { said: copy.error ?? "Did not start", bad: true };
  return { said: copy.state === "pending" ? "Starting" : null, bad: false };
}

function CopyRow({ copy, name, machine }: { copy: Copy; name: string; machine: string | null }) {
  const doing = useAgentConnectors((state) => state.doing[copyKey(copy)]);
  const { said, bad } = stateOf(copy, doing);
  const by = providerName(copy.provider);
  const live = !isOff(copy) && (!doing || doing.stage === "failed");
  return (
    <div role="listitem" className="group/copy relative">
      <CardRow lead={{ logo: <Mark provider={copy.provider} vivid /> }} name={by} fact={machine}>
        <span className="flex min-w-0 flex-none items-center gap-1.5">
          {doing && doing.stage !== "failed" && doing.stage !== "waiting" && doing.stage !== "command" && <Spinner />}
          {!bad && said && <span className="text-label text-t3">{said}</span>}
          {doing?.stage === "waiting" && (
            <>
              <Button small icon="external" onClick={() => openCopyPageAgain(copy)}>
                Open again
              </Button>
              <Button small look="quiet" onClick={() => leaveCopy(copy)}>
                Cancel
              </Button>
            </>
          )}
          {live && copy.state === "needs_auth" && copy.canSignIn && (
            <Button small onClick={() => void signInCopy(copy)}>
              Sign in
            </Button>
          )}
          {live && copy.state === "needs_auth" && !copy.canSignIn && isClaudeAi(copy) && (
            <Button small icon="external" onClick={openClaudeAi}>
              Open claude.ai
            </Button>
          )}
          {live && copy.state === "failed" && (
            <Button small onClick={() => void tryCopy(copy)}>
              Try again
            </Button>
          )}
          {copy.canRemove && <AskFirst icon="delete" label={`Remove from ${by}`} question={`Remove ${name} from ${by}${machine ? ` on ${machine}` : ""}?`} yes="Remove" problem={doing?.stage === "failed" ? doing.problem : undefined} onYes={() => removeCopy(copy)} />}
        </span>
      </CardRow>
      <span aria-hidden className="absolute top-0 right-2 left-11.5 h-px bg-line group-first/copy:hidden" />
      {doing?.stage === "command" && (
        <div className="mb-2 ml-11.5 flex items-center gap-1 rounded-r2 bg-box py-1 pr-1 pl-2.5">
          <code className="min-w-0 flex-1 font-mono text-label wrap-anywhere text-t1 select-text">{doing.command}</code>
          <CopyButton text={doing.command} />
        </div>
      )}
      {bad && (
        <p role="alert" className="pr-2 pb-2 pl-11.5 text-label wrap-anywhere text-bad select-text">
          {said}
        </p>
      )}
    </div>
  );
}
