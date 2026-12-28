import type { ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { Spinner } from "../../../kit/Signal";
import { useLanding } from "../../../kit/useLanding";
import { GITHUB_TOOL, type Why } from "../../../lib/gitConnect";
import { openUrl } from "../../../lib/host";
import { useGits } from "../../../state/gitAccounts";
import { connectGit, leaveGit, useGitConnects, useNameAmong } from "../../../state/gitConnect";
import { landGithub, readGithub, useGithub } from "../pages/github";
import { goInto, goToList } from "../pages/inside";
import { Way } from "./Way";

const WHY: Record<Why, string> = {
  expired: "That code ran out",
  refused: "It was not allowed on GitHub",
  offline: "Couldn’t reach GitHub",
  slow: "GitHub is taking too long to answer",
  stopped: "It was cut short",
  missing: "GitHub’s tool is not there",
  download: "Couldn’t get GitHub’s tool",
  unable: "GitHub’s tool can’t be installed here",
  other: "GitHub couldn’t finish connecting",
};

/** GitHub, and in its own row whatever keeps it from being connected, with one way on: by the tool of its machine where that has one, or by an account. */
export function GithubWay({ envId }: { envId: string }) {
  const now = useGitConnects((all) => all[envId]);
  const ways = useGits((state) => state.ways);
  const { answer, reading, failure, old } = useGithub();
  const state = answer?.status.state;
  // The account a tool signs in is that machine's own.
  const machine = useNameAmong(envId);
  const beside = !ways && machine ? `on ${machine}` : null;
  const connect = (tool = false) => void connectGit(envId, { tool, land: landGithub });
  const row = (children: ReactNode, fact?: string, bad = false) => (
    <Way of="GitHub" name="GitHub" {...{ beside, fact, bad }}>
      {children}
    </Way>
  );
  if (now?.stage === "installing")
    return row(
      <>
        <Spinner />
        <Button small onClick={() => leaveGit(envId)}>
          Cancel
        </Button>
      </>,
      "Getting GitHub’s tool",
    );
  if (now?.stage === "failed") {
    const { why, tool } = now;
    if (why === "unable") return row(<Act onClick={() => void openUrl(GITHUB_TOOL).catch(() => {})}>Get it from GitHub</Act>, WHY[why], true);
    if (why === "missing") return row(<Act onClick={() => goInto("tool")}>Install it</Act>, WHY[why], true);
    return row(<Act onClick={() => connect(tool)}>{why === "expired" ? "Get a new code" : "Try again"}</Act>, WHY[why], true);
  }
  const without = old || state === "missing";
  // The code is asked for: what is said meanwhile of the last answer changes nothing here.
  if (!now && !without && state !== "signed-out")
    return row(
      <Act busy={reading} onClick={() => void readGithub(true)}>
        Try again
      </Act>,
      failure ?? WHY.offline,
      true,
    );
  if (old && !ways) return null;
  const go = () => {
    if (!without) connect();
    else if (ways) void ways.join("GitHub").then((joined) => joined && goToList());
    else goInto("tool");
  };
  return row(
    // The first thing to do where nothing is connected, so it has the keys.
    <Button autoFocus small look="main" aria-label="Connect GitHub" busy={now?.stage === "asking"} onClick={go}>
      Connect
    </Button>,
  );
}

/** The one way on. It takes the keys if what had them is gone. */
function Act({ busy = false, onClick, children }: { busy?: boolean; onClick: () => void; children: ReactNode }) {
  const at = useLanding<HTMLButtonElement>(true);
  return (
    <Button ref={at} small look="main" busy={busy} onClick={onClick}>
      {children}
    </Button>
  );
}
