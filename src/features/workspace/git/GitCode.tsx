import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { Card } from "../../../kit/Card";
import { Icon } from "../../../kit/Icon";
import { Spinner } from "../../../kit/Signal";
import { useLanding } from "../../../kit/useLanding";
import { firstSight } from "../../../state/gitConnect";
import "./git.css";

type GitCodeProps = {
  code: string;
  /** What it waits for, if it is not the person. */
  waiting: string | null;
  /** To the page that takes it, in the person's own browser. */
  onOpen: () => void;
  onCancel: () => void;
};

/** The code that connects them, and the page of GitHub's that takes it. It goes on by itself once they say yes there. */
export function GitCode({ code, waiting, onOpen, onCancel }: GitCodeProps) {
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
              onOpen();
            }}
          >
            Open GitHub
          </Button>
        </Step>
      </Card>
      <div className="flex items-center justify-between gap-3 pl-3 in-data-flat:-ml-[2.4px] in-data-flat:pl-0">
        <span role="status" className="flex min-w-0 items-center gap-2 text-t3">
          <Spinner />
          <span className="truncate">{waiting ?? "Waiting for you on GitHub"}</span>
        </span>
        <Button small look="quiet" className="in-data-flat:-mr-2.5" onClick={onCancel}>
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
