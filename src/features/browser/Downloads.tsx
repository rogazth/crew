import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { Button } from "../../kit/Button";
import { Icon } from "../../kit/Icon";
import { IconButton } from "../../kit/IconButton";
import { PopCard } from "../../kit/PopCard";
import type { DownloadInfo } from "../../lib/browser/bridge";
import { downloadStatus, isRunning, overallProgress, progressOf } from "../../lib/browser/downloads";
import { browserHost } from "../../lib/host";
import { forgetDownload, forgetFinished, useDownloads } from "../../state/browserDownloads";

/** What was downloaded, in the bar while there is any: a ring while they come. */
export function Downloads() {
  const some = useDownloads(({ list }) => list.length > 0);
  const running = useDownloads(({ list }) => list.some(isRunning));
  if (!some) return null;
  return (
    <Popover.Root>
      <span className="relative flex">
        <Popover.Trigger render={<IconButton icon="download" label="Downloads" className={running ? "[&>svg]:size-3" : ""} />} />
        {running && <Ring />}
      </span>
      <PopCard label="Downloads" align="end" className="w-80">
        <List />
      </PopCard>
    </Popover.Root>
  );
}

const CIRCLE = 2 * Math.PI * 10;

/** How far they are, around the arrow. Of what does not say its size, a piece that turns. */
function Ring() {
  const done = useDownloads(({ list }) => overallProgress(list));
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={`pointer-events-none absolute inset-0.5 size-6 -rotate-90 ${done === null ? "animate-[spin_1.1s_linear_infinite]" : ""}`}>
      <circle cx="12" cy="12" r="10" opacity=".2" />
      <circle cx="12" cy="12" r="10" strokeLinecap="round" strokeDasharray={CIRCLE} strokeDashoffset={CIRCLE * (1 - (done ?? 0.25))} className="transition-[stroke-dashoffset] duration-200" />
    </svg>
  );
}

function List() {
  const list = useDownloads(({ list }) => list);
  return (
    <>
      <div className="flex max-h-72 flex-col overflow-y-auto [scrollbar-width:none]">
        {list.map((info) => (
          <Download key={info.id} info={info} />
        ))}
      </div>
      <span className="mx-2 my-1 h-px flex-none bg-line" />
      <Button small look="quiet" className="self-end" disabled={list.every((info) => isRunning(info) || info.state === "held")} onClick={forgetFinished}>
        Clear
      </Button>
    </>
  );
}

function Download({ info }: { info: DownloadInfo }) {
  const [problem, setProblem] = useState("");
  const { id, filename, state } = info;
  const running = isRunning(info);
  const done = state === "completed";
  const held = state === "held";
  const act = (what: "open" | "reveal" | "cancel" | "keep") =>
    void browserHost()
      ?.downloadAction(id, what)
      .then(setProblem)
      .catch(() => {});
  const failed = problem || state === "interrupted";
  return (
    <div className="flex flex-none items-center gap-2.5 rounded-r2 py-1.5 pr-1 pl-2">
      <span className="text-t3">
        <Icon name="file" />
      </span>
      <button type="button" disabled={!done} title={filename} className="flex min-w-0 flex-1 flex-col rounded-r1 text-left enabled:hover:[&>span:first-child]:underline" onClick={() => act("open")}>
        <span className={`max-w-full truncate leading-5 decoration-[var(--faint)] underline-offset-2 ${done || running || held ? "" : "text-t3"}`}>{filename || "Download"}</span>
        {running && <Progress done={progressOf(info)} />}
        <span className={`max-w-full truncate text-small tabular-nums ${failed ? "text-bad" : "text-t3"}`}>{problem || downloadStatus(info)}</span>
      </button>
      {running && <IconButton icon="x" label={`Cancel ${filename}`} onClick={() => act("cancel")} />}
      {done && <IconButton icon="folder" label="Show in folder" onClick={() => act("reveal")} />}
      {held && <IconButton icon="check" label={`Keep ${filename}`} onClick={() => act("keep")} />}
      {held && <IconButton icon="x" label={`Delete ${filename}`} onClick={() => act("cancel")} />}
      {!running && !done && !held && <IconButton icon="x" label={`Remove ${filename}`} onClick={() => forgetDownload(id)} />}
    </div>
  );
}

function Progress({ done }: { done: number | null }) {
  return (
    <span className="my-1 block h-[3px] w-full overflow-hidden rounded-full bg-on">
      <span className="block h-full origin-left rounded-full bg-ink transition-transform duration-200" style={{ transform: `scaleX(${done ?? 0.3})` }} />
    </span>
  );
}
