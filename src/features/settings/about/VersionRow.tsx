import { Button } from "../../../kit/Button";
import { CardRow } from "../../../kit/Card";
import { WaitLine } from "../../../kit/WaitLine";
import { momentOf } from "../../../lib/time";
import type { UpdateState } from "../../../lib/update";
import { canUpdate, checkForUpdates, useUpdate, type Failed } from "../../../state/update";
import { RestartToUpdate } from "../../update/RestartToUpdate";
import { useMinute } from "../../routines/useMinute";

/** The version that runs, how it stands with the published ones, and what is done about it. */
export function VersionRow({ version }: { version: string }) {
  const { now, failed, app } = useUpdate();
  const minute = useMinute();
  const updates = now !== null && canUpdate({ now, app });
  return (
    <CardRow name={`Version ${version}`} beside={app?.release === false ? "local build" : null} fact={updates && factOf(now, failed, minute)} bad={now?.phase === "error"} wraps>
      {updates && <Act now={now} />}
    </CardRow>
  );
}

function factOf(now: UpdateState, failed: Failed, minute: number): string | null {
  switch (now.phase) {
    case "ready":
    case "restarting":
      return `${now.offer.version} is ready, and installs when you quit`;
    case "error":
      return failed === "check" ? "Couldn’t check for updates" : "The update couldn’t be downloaded";
    case "idle":
    case "latest":
      return now.checkedAt === null ? null : `Up to date, checked ${sentence(momentOf(now.checkedAt, minute))}`;
    // Under way: a line stays under the name, so nothing moves as it goes on.
    default:
      return now.checkedAt === null ? null : `Checked ${sentence(momentOf(now.checkedAt, minute))}`;
  }
}

/** "today at 8:00 am", in the middle of a sentence. */
const sentence = (moment: string) => moment.replace(/^(Today|Yesterday)/, (day) => day.toLowerCase());

function Act({ now }: { now: UpdateState }) {
  switch (now.phase) {
    case "available":
      return <WaitLine text={`Downloading ${now.offer.version}`} />;
    case "downloading":
      return <WaitLine text={`Downloading ${now.offer.version}`} part={now.total ? now.received / now.total : null} />;
    case "staging":
      return <WaitLine text={`Getting ${now.offer.version} ready`} />;
    case "ready":
    case "restarting":
      return <RestartToUpdate look="main">Restart to update</RestartToUpdate>;
    default:
      return (
        <Button small busy={now.phase === "checking"} onClick={checkForUpdates}>
          {now.phase === "error" ? "Try again" : "Check for updates"}
        </Button>
      );
  }
}
