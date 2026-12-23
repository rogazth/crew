// A workspace's repositories in its settings: each with its state, a retry
// for a copy that failed, and a way out of the workspace that leaves the
// folder where it is; then "Add repository" (AddRepository.tsx). Shared by
// several machines, each repository opens how it is on every one of them, and
// the folders with no address are listed apart, under the one they are on.
import { ChevronDownIcon, FolderIcon, GitBranchIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { EnvGlyph } from "../chrome/EnvBits";
import { Button, IconButton } from "../chrome/kit";
import { Section } from "../chrome/SettingsSection";
import { useNow } from "../hooks/useNow";
import { useReposAcross } from "../hooks/useRepoMachines";
import * as api from "../lib/api";
import { LOCAL, linkOf } from "../lib/client/registry";
import { machineState } from "../lib/envText";
import { open } from "../lib/host";
import {
  OTHER_REPOSITORY,
  copiedFrom,
  isCopy,
  problemDetail,
  problemText,
  removeHint,
  repoDetail,
  stateOf,
  type RepoState,
} from "../lib/newWorkspace";
import type { RepoSource, WorkspaceRepo } from "../lib/protocol";
import type { Workspace } from "../lib/types";
import { acrossSummary, placeText, removesOn, type FoldersOf, type PlacedRepo, type RepoAcross, type RepoMachine } from "../lib/workspaceRepos";
import { FolderPath } from "../chrome/FolderPath";
import { AddRepository, type AddFailure } from "./AddRepository";

const DIVIDED = "w-full rounded-xl bg-card px-4 [&>*+*]:border-t [&>*+*]:border-hairline";

const TONES: Record<RepoState["tone"], string> = {
  ok: "text-text-muted",
  busy: "text-text-muted",
  problem: "text-danger",
};

const plain = (failure: unknown) => String(failure instanceof Error ? failure.message : failure).replace(/^Error:\s*/, "");

/**
 * `local`: the workspace is on this Mac, so a folder can be picked for it.
 * The list comes with the workspace; `workspace-changed` brings it again.
 */
export function WorkspaceRepos({
  workspace,
  local,
  onOpenTerminal,
}: {
  workspace: Workspace;
  local: boolean;
  /** A terminal in the workspace on a machine, where what a copy lacks is put right. */
  onOpenTerminal: (envId: string) => void;
}) {
  const repos = workspace.repos ?? [];
  const across = useReposAcross(workspace.id);
  // With one machine there is no other to tell apart.
  const several = across.machines.length > 1;
  const [problem, setProblem] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>) {
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(plain(error));
    }
  }

  // One after the other, so two of the same name get the names crewd gives them in order.
  async function add(sources: RepoSource[]): Promise<AddFailure[]> {
    setProblem(null);
    const failed: AddFailure[] = [];
    for (const source of sources) await api.addRepo(workspace.id, source).catch((error) => failed.push({ source, problem: plain(error) }));
    return failed;
  }

  async function linkFolder() {
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked === "string") await run(() => api.addRepo(workspace.id, { path: picked }));
  }

  const retry = async (key: string, name: string, envId?: string) => {
    const tried = await api.retryRepo(workspace.id, key, envId);
    // Its folder still holds the other one: nothing was copied, and the button says why.
    if (tried.error === OTHER_REPOSITORY) throw new Error(`The other repository is still in ${name}'s folder. Move it first.`);
  };

  return (
    <>
      <Section title="Repositories">
        <div className="@container flex flex-col items-start gap-3">
          {(several ? across.repos : repos).length === 0 ? (
            <p data-empty className="w-full rounded-xl bg-card px-4 py-3.5 text-[13px] text-text-muted">
              No repositories here yet.
            </p>
          ) : several ? (
            <ul aria-label="Repositories" className={DIVIDED}>
              {across.repos.map((repo) => (
                <AcrossRow
                  key={repo.key}
                  repo={repo}
                  onOpenTerminal={onOpenTerminal}
                  onRetry={(there, envId) => void run(() => retry(there.key, there.name, envId))}
                  onRemove={() => {
                    const envId = removesOn(across.machines, (machine) => repo.at.some((place) => place.machine === machine && place.repo !== null));
                    // Each machine knows it by the key it gave it.
                    const there = repo.at.find((place) => place.machine.envId === envId)?.repo;
                    void run(() => api.removeRepo(workspace.id, there?.key ?? repo.key, envId));
                  }}
                />
              ))}
            </ul>
          ) : (
            <ul aria-label="Repositories" className={DIVIDED}>
              {repos.map((repo) => (
                <RepoRow
                  key={repo.key}
                  repo={repo}
                  onRetry={() => void run(() => retry(repo.key, repo.name))}
                  onRemove={() => void run(() => api.removeRepo(workspace.id, repo.key))}
                />
              ))}
            </ul>
          )}
          {problem && (
            <p data-error role="alert" className="px-1 text-[12px] leading-4 text-danger">
              {problem}
            </p>
          )}
          <AddRepository
            workspaceId={workspace.id}
            have={several ? across.repos.flatMap((repo) => repo.keys) : repos.flatMap((repo) => [repo.key, ...repo.also])}
            onAdd={add}
            onLinkFolder={local ? () => void linkFolder() : undefined}
          />
        </div>
      </Section>
      {several && across.folders.length > 0 && (
        <FoldersByMachine
          groups={across.folders}
          onRemove={({ machine }, folder) => void run(() => api.removeRepo(workspace.id, folder.key, removesOn(across.machines, (one) => one === machine)))}
        />
      )}
    </>
  );
}

const EVERYWHERE = "Take it out of this workspace on every machine. Its files stay on disk.";

/** Why a machine can't be asked now, for its line; null when it can, or when this window can't tell. */
function awayText(machine: RepoMachine, now: number): string | null {
  const link = machine.on || machine.envId === null || machine.envId === LOCAL ? null : linkOf(machine.envId);
  return link && machineState(link, now).replace(/…$/, "");
}

/** A repository over the machines that share the workspace: where it comes from, how it is in a few words, and each machine's own under it. */
function AcrossRow({
  repo,
  onOpenTerminal,
  onRetry,
  onRemove,
}: {
  repo: RepoAcross;
  onOpenTerminal: (envId: string) => void;
  onRetry: (there: PlacedRepo, envId: string) => void;
  onRemove: () => void;
}) {
  const summary = acrossSummary(repo);
  // What needs the person is open from the start.
  const [open, setOpen] = useState(summary.tone === "problem");
  const places = useId();
  const now = useNow(60_000, open);
  return (
    <li data-repo={repo.name}>
      <div className="grid min-h-14 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 py-2.5 @md:grid-cols-[16px_minmax(0,1fr)_auto_auto]">
        <GitBranchIcon className="size-4 shrink-0 text-icon" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[13px] font-medium" title={repo.name}>
            {repo.name}
          </span>
          <span className="truncate text-[12px] text-text-muted">{copiedFrom(repo.key)}</span>
        </span>
        <span
          data-summary
          title={summary.label}
          className={`col-start-2 row-start-2 truncate text-[12px] @md:col-start-3 @md:row-start-1 @md:max-w-56 ${TONES[summary.tone]}`}
        >
          {summary.label}
        </span>
        <span className="col-start-3 row-span-2 row-start-1 flex items-center gap-1 @md:col-start-4 @md:row-span-1">
          <IconButton
            icon={ChevronDownIcon}
            label={`Where ${repo.name} is`}
            aria-expanded={open}
            aria-controls={places}
            className={`size-7 [&_svg]:transition-transform ${open ? "[&_svg]:rotate-180" : ""}`}
            onClick={() => setOpen((was) => !was)}
          />
          <IconButton icon={XIcon} label={`Remove ${repo.name}`} title={EVERYWHERE} className="size-7" onClick={onRemove} />
        </span>
      </div>
      {open && (
        <ul id={places} aria-label={`Machines with ${repo.name}`} className="flex flex-col pb-2.5 @md:pl-7">
          {repo.at.map(({ machine, repo: there }) => (
            <PlaceLine
              key={machine.key}
              machine={machine}
              repo={there}
              away={awayText(machine, now)}
              onOpenTerminal={onOpenTerminal}
              onRetry={onRetry}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function PlaceLine({
  machine,
  repo,
  away,
  onOpenTerminal,
  onRetry,
}: {
  machine: RepoMachine;
  repo: PlacedRepo | null;
  away: string | null;
  onOpenTerminal: (envId: string) => void;
  onRetry: (there: PlacedRepo, envId: string) => void;
}) {
  const { text, path, tone, detail, retry } = placeText(machine, repo, away);
  const { envId } = machine;
  return (
    <li data-repo-machine={machine.name} className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 py-1.5">
      <EnvGlyph remote={!machine.local} className="size-3.5" />
      <span className="flex min-w-0 flex-1 basis-52 flex-col text-[12.5px] leading-4">
        <span className="truncate" title={machine.name}>
          {machine.name}
        </span>
        <span title={detail ?? undefined} className={`flex min-w-0 gap-1 text-[12px] ${TONES[tone]}`}>
          <span className={path ? "shrink-0" : "min-w-0 wrap-anywhere"}>{text}</span>
          {path && <FolderPath path={path} mono={false} className="min-w-0 flex-1" />}
        </span>
      </span>
      {retry && repo && envId && (
        <span className="ml-6 flex shrink-0 items-center gap-1.5 @md:ml-0">
          {repo.state === "no-access" && (
            <Button size="sm" variant="ghost" onClick={() => onOpenTerminal(envId)}>
              Open terminal
            </Button>
          )}
          <Button size="sm" onClick={() => onRetry(repo, envId)}>
            {repo.state === "missing" ? "Copy again" : "Try again"}
          </Button>
        </span>
      )}
    </li>
  );
}

/** The folders with no address to copy them from: each stays on the one machine it is on. */
function FoldersByMachine({ groups, onRemove }: { groups: FoldersOf[]; onRemove: (group: FoldersOf, folder: PlacedRepo) => void }) {
  const now = useNow(60_000);
  return (
    <Section title="Folders">
      <p className="-mt-1 mb-3 text-[12px] leading-4 text-text-muted">Each one stays on its machine. Chats on the others can’t open it.</p>
      <div className="flex flex-col gap-4">
        {groups.map((group) => {
          const { machine, folders } = group;
          const away = awayText(machine, now);
          const only = `Only on ${machine.local ? "this Mac" : machine.name}`;
          return (
            <div key={machine.key} data-only-on={machine.name}>
              <p className="mb-2 flex min-w-0 items-center gap-2 text-[12.5px]">
                <EnvGlyph remote={!machine.local} className="size-3.5" />
                <span className="truncate font-medium" title={only}>
                  {only}
                </span>
                {away && <span className="shrink-0 text-[12px] text-text-muted">{away}</span>}
              </p>
              <ul aria-label={only} className={DIVIDED}>
                {folders.map((folder) => (
                  <FolderRow key={folder.key} folder={folder} onRemove={() => onRemove(group, folder)} />
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function FolderRow({ folder, onRemove }: { folder: PlacedRepo; onRemove: () => void }) {
  const why = problemText(folder);
  const problem = folder.state === "missing" || folder.state === "no-access";
  return (
    <li data-repo={folder.name} className="flex min-h-14 items-center gap-3 py-2.5">
      <FolderIcon className="size-4 shrink-0 text-icon" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium" title={folder.name}>
          {folder.name}
        </span>
        <FolderPath path={folder.path} mono={false} />
        {why && <span className={`text-[12px] leading-4 ${problem ? "text-danger" : "text-text-muted"}`}>{why}</span>}
      </span>
      <IconButton icon={XIcon} label={`Remove ${folder.name}`} title="Take it out of this workspace. Its files stay on disk." className="size-7" onClick={onRemove} />
    </li>
  );
}

function RepoRow({ repo, onRetry, onRemove }: { repo: WorkspaceRepo; onRetry: () => void; onRemove: () => void }) {
  const state = stateOf(repo);
  const why = problemText(repo);
  // Git's own words, for whoever wants them, under the plain ones.
  const said = problemDetail(repo);
  const Glyph = repo.origin === "cloned" ? GitBranchIcon : FolderIcon;
  // Only a copy is made again: a linked folder is the person's to put back.
  const retry = isCopy(repo) && (repo.state === "no-access" || repo.state === "missing");
  const detail = repoDetail(repo);
  return (
    <li className="flex min-h-14 items-center gap-3 py-2.5" data-repo={repo.name}>
      <Glyph className="size-4 shrink-0 text-icon" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-[13px] font-medium">{repo.name}</span>
          <span data-state={repo.state} className={`shrink-0 text-[12px] ${TONES[state.tone]}`}>
            {state.label}
          </span>
        </span>
        {why && (
          <span className="line-clamp-2 text-[12px] leading-4 text-text-muted" title={[why, said ?? repo.path].join("\n")}>
            {why}
          </span>
        )}
        {/* Which folder it is, whatever is wrong with it: the person's own to find. */}
        {(!why || !isCopy(repo)) && <DetailLine {...detail} />}
      </div>
      {retry && (
        <Button
          size="sm"
          variant="ghost"
          icon={RotateCwIcon}
          title={repo.error === OTHER_REPOSITORY ? "Once the other repository is out of its folder, Crew copies this one there again." : undefined}
          onClick={onRetry}
        >
          {repo.state === "missing" ? "Copy again" : "Try again"}
        </Button>
      )}
      <IconButton icon={XIcon} label={`Remove ${repo.name}`} title={removeHint(repo)} className="size-7" onClick={onRemove} />
    </li>
  );
}

/** Where a repository comes from, and the folder a linked one stays in, its end always showing. */
export function DetailLine({ lead, path }: { lead: string; path: string | null }) {
  return (
    <span className="flex min-w-0 gap-1 text-[12px] text-text-muted" title={path ?? lead}>
      <span className={path ? "shrink-0" : "truncate"}>{lead}</span>
      {path && <FolderPath path={path} mono={false} className="min-w-0 flex-1" />}
    </span>
  );
}
