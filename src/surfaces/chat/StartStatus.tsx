import type { StartMachines, useMachineSetup } from "../../hooks/useStartMachine";
import type { SendProblem } from "../../hooks/useStartSend";
import { LOCAL } from "../../lib/client/route";
import { lackingRepos } from "../../lib/startMachine";
import { ActionWord } from "./ComposerParts";
import { alertMark, busyMark, Lacking, machineMark, NoticeLine, StartNotice } from "./StartNotice";

/** The one thing to say about the chosen machine, the most pressing first; nothing when it is ready, or on its way (SetupClip.tsx). */
export function StartStatus({
  machines,
  setup,
  sending,
  problem,
  swapped,
  onOpenTerminal,
}: {
  machines: StartMachines;
  setup: ReturnType<typeof useMachineSetup>;
  sending: string | null;
  problem: SendProblem | null;
  /** The picked provider isn't on the machine: the one it would have been, and the one used. */
  swapped: { from: string; to: string } | null;
  onOpenTerminal?: ((envId: string) => void) | undefined;
}) {
  const { current, away } = machines;
  if (!current) return null;
  const busy = setup.busy === current.envId;
  const failed = setup.failed?.envId === current.envId ? setup.failed.error : null;
  const lacking = lackingRepos(current.repos).length > 0;
  const notices = [];

  if (sending) notices.push(<NoticeLine key="sending" icon={busyMark}>Sending files to {sending}…</NoticeLine>);
  if (problem) notices.push(<NoticeLine key="problem" icon={alertMark} title={problem.detail}>{problem.text}</NoticeLine>);
  if (away) {
    notices.push(
      <NoticeLine key="away" icon={machineMark(away.envId)}>
        {away.name} is off. This session will start on {current.name}.
      </NoticeLine>,
    );
  }
  if (busy || current.state === "cloning") {
    // On its way: the clip on the composer says so.
  } else if (current.state === "setup") {
    // Where the composer goes says it isn't there, and what came of putting it (NotHereRow.tsx).
  } else if (failed && current.state !== "ready") {
    notices.push(
      <NoticeLine
        key="failed"
        icon={alertMark}
        title={failed === "update" ? undefined : failed}
        actions={failed === "update" ? null : <ActionWord onClick={() => setup.run(current.envId)}>Try again</ActionWord>}
      >
        {failed === "update" ? `Update Crew on ${current.name} to set it up there.` : `${current.name} couldn't be set up.`}
      </NoticeLine>,
    );
  } else if (current.state === "update") {
    notices.push(<NoticeLine key="update" icon={alertMark}>Update Crew on {current.name} to start sessions there.</NoticeLine>);
  } else if (lacking) {
    notices.push(
      <Lacking
        key="lacking"
        machine={current}
        actions={
          <>
            <ActionWord onClick={() => setup.run(current.envId)}>Try again</ActionWord>
            {onOpenTerminal && (
              <ActionWord onClick={() => onOpenTerminal(current.envId)}>
                {current.envId === LOCAL ? "Open terminal" : `Open terminal on ${current.name}`}
              </ActionWord>
            )}
          </>
        }
      />,
    );
  }
  if (swapped) {
    notices.push(
      <NoticeLine key="swapped" icon={machineMark(current.envId)}>
        {swapped.from} isn't installed on {current.name}. Using {swapped.to}.
      </NoticeLine>,
    );
  }

  return notices.length > 0 ? <StartNotice>{notices}</StartNotice> : null;
}
