// What the chosen machine needs said above the start screen's composer: that
// it isn't set up, how setting it up goes, what it lacks, or why a message did
// not leave.
import { CheckIcon, LoaderIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { EnvGlyph } from "../../chrome/EnvBits";
import { LOCAL } from "../../lib/client/route";
import type { WorkspaceRepo } from "../../lib/protocol";
import { lackDetail, lackText, lackingRepos, type StartMachine } from "../../lib/startMachine";
import { RAISED } from "../settings/ui";

export function StartNotice({ children }: { children: ReactNode }) {
  return (
    <div data-start-notice role="status" className="mx-auto w-full max-w-chat shrink-0 px-6 pb-2">
      <div className={`flex flex-col gap-1 rounded-xl py-1.5 pr-1.5 pl-2.5 text-[12.5px] ${RAISED}`}>{children}</div>
    </div>
  );
}

/** One line of it. The words wrap rather than cut: a machine's name and a repository's can both be long. */
export function NoticeLine({ icon, children, detail, actions, title }: { icon: ReactNode; children: ReactNode; detail?: ReactNode; actions?: ReactNode; title?: string | undefined }) {
  return (
    <div title={title} className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2.5">
      {/* The icon stays beside its words; the actions are what drop to their own line. */}
      <span className="flex min-w-0 grow basis-72 items-center gap-2.5">
        <span className="grid size-4 shrink-0 place-items-center text-text-muted">{icon}</span>
        <span className="min-w-0 font-medium wrap-anywhere text-text">{children}</span>
        {detail && <span className="text-text-muted tabular-nums">{detail}</span>}
      </span>
      {actions && <span className="ml-auto flex shrink-0 items-center">{actions}</span>}
    </div>
  );
}

/** The glyph of the machine a line speaks of, as its selector draws it. */
export const machineMark = (envId: string) => <EnvGlyph remote={envId !== LOCAL} className="size-4" />;
export const alertMark = <TriangleAlertIcon aria-hidden className="size-4 text-warning" />;
export const busyMark = <LoaderIcon aria-hidden className="size-3.5 animate-spin" />;

const PROGRESS: Record<string, string> = { cloning: "Copying…", ready: "Ready", "no-access": "No access", missing: "Missing" };

function RepoProgress({ repo }: { repo: WorkspaceRepo }) {
  const icon =
    repo.state === "cloning" ? busyMark
    : repo.state === "ready" ? <CheckIcon aria-hidden className="size-3.5" />
    : alertMark;
  return (
    <div data-repo-progress={repo.state} className="flex min-w-0 items-center gap-2.5 pl-[26px]">
      <span className="grid size-4 shrink-0 place-items-center text-text-muted">{icon}</span>
      <span className="min-w-0 truncate text-text">{repo.name}</span>
      <span className="shrink-0 text-text-muted">{PROGRESS[repo.state] ?? "Needs attention"}</span>
    </div>
  );
}

/** How setting a machine up goes, repository by repository. */
export function SettingUp({ machine }: { machine: StartMachine }) {
  return (
    <>
      <NoticeLine icon={busyMark}>Setting up on {machine.name}…</NoticeLine>
      <div className="flex max-h-28 flex-col gap-1 overflow-y-auto pb-1">
        {machine.repos.map((repo) => (
          <RepoProgress key={repo.key} repo={repo} />
        ))}
      </div>
    </>
  );
}

/** What a set up machine lacks, one line each, and the ways out of it. */
export function Lacking({ machine, actions }: { machine: StartMachine; actions: ReactNode }) {
  const lacking = lackingRepos(machine.repos);
  return (
    <>
      <div className="flex max-h-28 flex-col overflow-y-auto">
        {lacking.map((repo) => (
          <NoticeLine key={repo.key} icon={alertMark} title={lackDetail(repo)}>
            {lackText(machine.name, repo)}
          </NoticeLine>
        ))}
      </div>
      <div className="flex flex-wrap justify-end">{actions}</div>
    </>
  );
}
