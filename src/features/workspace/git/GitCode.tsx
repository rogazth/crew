import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { Card } from "../../../kit/Card";
import { Icon } from "../../../kit/Icon";
import { Spinner } from "../../../kit/Signal";
import { useLanding } from "../../../kit/useLanding";
import { GITHUB_DEVICE } from "../../../lib/gitConnect";
import { openUrl } from "../../../lib/host";
import { firstSight, leaveGit, useAway } from "../../../state/gitConnect";
import { machineName } from "../../../state/machines";
import "./git.css";

/** The code that connects them, and the page of GitHub's that takes it, in the person's own browser. It goes on by itself once they say yes there. */
export function GitCode({ envId, code }: { envId: string; code: string }) {
  const away = useAway(envId);
  const open = useLanding<HTMLButtonElement>(true);
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(code).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  // It comes back each time a typed link is cleared, and by then they may have copied something else.
  useEffect(() => {
    if (!firstSight(code)) return;
    void navigator.clipboard.writeText(code).then(
      () => setCopied(true),
      () => {},
    );
  }, [code]);
  return (
    <div className="git-in flex flex-col gap-2">
      <Card role="list" aria-label="Connect GitHub">
        <Step number={1} words={<span className="git-code">{code}</span>}>
          <Button small className="min-w-20" onClick={() => void copy()}>
            {copied && <Icon name="check" size={14} />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </Step>
        <Step number={2} words="Paste it on GitHub">
          <Button
            ref={open}
            look="main"
            onClick={() => {
              // They may have copied something else since.
              void copy();
              void openUrl(GITHUB_DEVICE).catch(() => {});
            }}
          >
            Open GitHub
          </Button>
        </Step>
      </Card>
      <div className="flex items-center justify-between gap-3 pl-3">
        <span role="status" className="flex min-w-0 items-center gap-2 text-t3">
          <Spinner />
          <span className="truncate">{away ? `Waiting for ${machineName(envId)} to be back` : "Waiting for you on GitHub"}</span>
        </span>
        <Button small look="quiet" onClick={() => leaveGit(envId)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function Step({ number, words, children }: { number: number; words: ReactNode; children: ReactNode }) {
  return (
    <div role="listitem" className="group/step flex min-h-14 items-center gap-3 px-2">
      <span className="grid size-7 flex-none place-items-center rounded-r2 bg-box font-medium text-t2">{number}</span>
      <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch shadow-[0_-1px_var(--line)] [--card:var(--raised)] group-first/step:shadow-none">
        <span className="min-w-0 flex-1 font-medium">{words}</span>
        {children}
      </span>
    </div>
  );
}
