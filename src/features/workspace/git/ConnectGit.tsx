import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { PreviewMark } from "../../../kit/PreviewMark";
import { Spinner } from "../../../kit/Signal";
import { useLanding } from "../../../kit/useLanding";
import { GITHUB_TOOL, type Why } from "../../../lib/gitConnect";
import { openUrl } from "../../../lib/host";
import { connectGit, leaveGit, useGitConnects, useNameAmong } from "../../../state/gitConnect";
import { GitCode } from "./GitCode";
import { GitMark, type GitProvider } from "./GitMark";
import "./git.css";

type ConnectGitProps = {
  envId: string;
  /** What the machine says of its GitHub, or null if it could not be asked, and why. */
  state: string | null;
  failure: string | null;
  /** It is being asked again. */
  reading: boolean;
  onAgain: () => void;
  /** Reads what is there once it is connected, and says whether it could. */
  land: () => Promise<boolean>;
};

/** Over the field, while there is no account to list repositories from: connecting one, from the first press until they are there. */
export function ConnectGit({ envId, state, failure, reading, onAgain, land }: ConnectGitProps) {
  const now = useGitConnects((all) => all[envId]);
  const connect = (tool = false) => void connectGit(envId, { tool, land });

  if (now?.stage === "waiting") return <GitCode envId={envId} code={now.code} />;
  if (now?.stage === "landing") return <Landing />;
  if (now?.stage === "installing")
    return (
      <Place words="Getting GitHub’s tool" busy>
        <Button onClick={() => leaveGit(envId)}>
          Cancel
        </Button>
      </Place>
    );
  if (now?.stage === "failed" && now.why !== "missing") {
    const { why, tool } = now;
    return (
      <Place words={WHY[why]} bad>
        {why === "unable" ? (
          <Act onClick={() => void openUrl(GITHUB_TOOL).catch(() => {})}>Get it from GitHub</Act>
        ) : (
          <Act onClick={() => connect(tool)}>{why === "expired" ? "Get a new code" : "Try again"}</Act>
        )}
      </Place>
    );
  }
  if (state === "missing" || now?.stage === "failed") return <NoTool envId={envId} onInstall={() => connect(true)} />;
  // The code is asked for: what is said meanwhile of the last answer changes nothing here.
  if (state !== "signed-out" && now?.stage !== "asking")
    return (
      <Place words={failure ?? WHY.offline} bad>
        <Act busy={reading} onClick={onAgain}>
          Try again
        </Act>
      </Place>
    );
  return <Invite envId={envId} asking={now?.stage === "asking"} onConnect={() => connect()} />;
}

const WHY: Record<Exclude<Why, "missing">, string> = {
  expired: "That code ran out",
  refused: "It was not allowed on GitHub",
  offline: "Couldn’t reach GitHub. Check the connection.",
  slow: "GitHub is taking too long to answer",
  stopped: "It was cut short",
  download: "Couldn’t get GitHub’s tool",
  unable: "Crew can’t install GitHub’s tool here",
  other: "GitHub couldn’t finish connecting",
};

/** GitHub's mark stays where it is, whatever is said under it. */
function Place({ words, bad = false, busy = false, small, children }: { words: string; bad?: boolean; busy?: boolean; small?: string; children: ReactNode }) {
  return (
    <div className="git-in flex flex-col items-center gap-3 pt-1 text-center text-t1">
      <GitMark of="GitHub" size={32} />
      <p role={bad ? "alert" : "status"} className="flex items-center gap-2 leading-5 text-pretty wrap-anywhere">
        {busy && <Spinner />}
        {words}
      </p>
      {small && <p className="-mt-2 text-label text-balance text-t3">{small}</p>}
      {children}
    </div>
  );
}

/** The one way on. It takes the keys if what had them is gone. */
function Act({ busy = false, onClick, children }: { busy?: boolean; onClick: () => void; children: ReactNode }) {
  const at = useLanding<HTMLButtonElement>(true);
  return (
    <Button ref={at} look="main" busy={busy} onClick={onClick}>
      {children}
    </Button>
  );
}

/** Said before anything is put on their machine: what it is, from where and into where. */
function NoTool({ envId, onInstall }: { envId: string; onInstall: () => void }) {
  const machine = useNameAmong(envId);
  return (
    <Place words={`Crew needs a small tool from GitHub${machine ? ` on ${machine}` : ""}`} small="GitHub CLI, from github.com/cli/cli into ~/.local/bin, or with Homebrew if there is one">
      <Act onClick={onInstall}>Install</Act>
    </Place>
  );
}

const toField = (from: HTMLElement | null) => from?.closest("main")?.querySelector<HTMLElement>("[role=combobox]")?.focus({ preventScroll: true });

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

const OTHERS: GitProvider[] = ["GitLab", "Bitbucket"];

/** The first thing to do where nothing is connected, so it has the keys. */
function Invite({ envId, asking, onConnect }: { envId: string; asking: boolean; onConnect: () => void }) {
  const machine = useNameAmong(envId);
  return (
    <div className="git-in flex flex-col items-center gap-3 pt-1 text-t1">
      <GitMark of="GitHub" size={32} />
      <Button autoFocus look="main" className="max-w-full" busy={asking} onClick={onConnect}>
        <span className="truncate">Connect GitHub{machine && ` on ${machine}`}</span>
      </Button>
    </div>
  );
}

/** The ones Crew can't connect yet, quieter than everything, at the very end. */
export function OtherGits({ envId }: { envId: string }) {
  const stage = useGitConnects((all) => all[envId]?.stage);
  const [other, setOther] = useState<GitProvider | null>(null);
  // Not while one is being connected.
  if (stage === "waiting" || stage === "landing" || stage === "installing") return null;
  return (
    <div className="mt-auto flex flex-none flex-col items-center">
      <div className="flex flex-wrap justify-center gap-1">
        {OTHERS.map((name) => (
          <Button
            key={name}
            small
            look="quiet"
            onClick={(event) => {
              setOther(name);
              toField(event.currentTarget);
            }}
          >
            <GitMark of={name} size={13} />
            {name}
            <PreviewMark why={`Crew can’t connect ${name} yet`} />
          </Button>
        ))}
      </div>
      {/* Its room is always there. */}
      <p role="status" className="min-h-4 text-center text-label text-t2">
        {other && `Crew can’t connect ${other} yet. Paste a link instead.`}
      </p>
    </div>
  );
}
