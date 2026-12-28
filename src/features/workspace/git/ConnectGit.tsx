import { useEffect, useRef } from "react";
import { Button } from "../../../kit/Button";
import { Card } from "../../../kit/Card";
import { Icon } from "../../../kit/Icon";
import { Spinner } from "../../../kit/Signal";
import { GITHUB_DEVICE } from "../../../lib/gitConnect";
import { openUrl } from "../../../lib/host";
import { useGits } from "../../../state/gitAccounts";
import { leaveGit, useAway, useGitConnects, useNameAmong } from "../../../state/gitConnect";
import { machineName } from "../../../state/machines";
import { useGithub } from "../pages/github";
import { goInto, goToList } from "../pages/inside";
import { GitCode } from "./GitCode";
import { GithubWay } from "./GithubWay";
import { GitMark } from "./GitMark";
import { toField } from "./toField";
import { Way } from "./Way";
import "./git.css";

/** The gits there are to connect, and the code of GitHub's, from the first press until it is connected. */
export function ConnectGit({ envId }: { envId: string }) {
  const now = useGitConnects((all) => all[envId]);
  const away = useAway(envId);
  const { accounts, joining, ways } = useGits();
  const found = useGithub((github) => github.answer?.status.state === "ready");
  if (now?.stage === "waiting")
    return <GitCode code={now.code} waiting={away ? `Waiting for ${machineName(envId)} to be back` : null} onOpen={() => void openUrl(GITHUB_DEVICE).catch(() => {})} onCancel={() => leaveGit(envId)} />;
  if (now?.stage === "landing") return <Landing />;
  if (joining?.git === "GitHub" && ways) return <GitCode code={joining.code} waiting={null} onOpen={ways.opened} onCancel={ways.leave} />;
  const has = (git: string) => accounts.some((one) => one.git === git);
  return (
    <Card role="list" aria-label="Ways to connect" className="git-in">
      {!found && !has("GitHub") && <GithubWay envId={envId} />}
      {ways && !has("GitLab") && (
        <Way of="GitLab" name="GitLab" fact={joining?.git === "GitLab" ? "Waiting for you in your browser" : null}>
          {joining?.git === "GitLab" ? (
            <>
              <Spinner />
              <Button small onClick={ways.leave}>
                Cancel
              </Button>
            </>
          ) : (
            <Button small aria-label="Connect GitLab" onClick={() => void ways.join("GitLab").then((joined) => joined && goToList())}>
              Connect
            </Button>
          )}
        </Way>
      )}
      {ways && (
        <Way of={null} name="Another server" press>
          <button type="button" aria-label="Another server" className="absolute inset-0 rounded-r2" onClick={() => goInto("another")} />
          <Icon name="chevron-right" size={14} className="mr-1 text-faint in-data-flat:-mr-[4.8px]" />
        </Way>
      )}
    </Card>
  );
}

/** The accounts that are connected, each with the way out of it, and what else there is to connect. */
export function GitAccounts({ envId }: { envId: string }) {
  const { accounts, ways } = useGits();
  return (
    <div className="flex flex-col gap-3">
      <Card role="list" aria-label="Accounts">
        {accounts.map(({ id, git, host, who }) => (
          <Way key={id} of={git} name={git ?? host} fact={who}>
            <Button small aria-label={`Disconnect ${git ?? host}`} onClick={() => ways?.forget(id)}>
              Disconnect
            </Button>
          </Way>
        ))}
      </Card>
      <ConnectGit envId={envId} />
    </div>
  );
}

/** Said before anything is put on their machine: what it is, from where and into where. */
export function InstallTool({ envId, onInstall }: { envId: string; onInstall: () => void }) {
  const machine = useNameAmong(envId);
  return (
    <div className="flex flex-col items-center gap-3 pt-6 text-center text-t1">
      <GitMark of="GitHub" size={32} />
      <p className="leading-5 text-pretty">A small tool from GitHub is needed{machine && ` on ${machine}`}</p>
      <p className="-mt-2 max-w-90 text-label text-balance text-t3">GitHub CLI, from github.com/cli/cli into ~/.local/bin, or with Homebrew if there is one</p>
      <Button autoFocus look="main" onClick={onInstall}>
        Install
      </Button>
    </div>
  );
}

/** They said yes. The keys go where the list is searched, if what had them is gone. */
function Landing() {
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) toField(at.current);
  }, []);
  return (
    <div ref={at} role="status" className="git-in flex items-center gap-2 leading-5 text-t3">
      <Spinner />
      Finding your repositories
    </div>
  );
}
