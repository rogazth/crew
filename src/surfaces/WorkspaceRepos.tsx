// A workspace's repositories in its settings: each with its state, a retry
// for a copy that failed, and a way out of the workspace that leaves the
// folder where it is; then "Add repository" (AddRepository.tsx). A workspace
// from before that still links folders outside it says so first, with a way
// to bring them in.
import { FolderIcon, FolderInputIcon, GitBranchIcon, LoaderCircleIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button, IconButton } from "../chrome/kit";
import { Section } from "../chrome/SettingsSection";
import * as api from "../lib/api";
import { open } from "../lib/host";
import {
  OTHER_REPOSITORY,
  isCopy,
  isLink,
  outsideOf,
  problemDetail,
  problemText,
  removeHint,
  repoDetail,
  stateOf,
  type RepoState,
} from "../lib/newWorkspace";
import type { RepoSource, WorkspaceRepo } from "../lib/protocol";
import type { Workspace } from "../lib/types";
import { FolderPath } from "../chrome/FolderPath";
import { AddRepository, type AddFailure } from "./AddRepository";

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
export function WorkspaceRepos({ workspace, local }: { workspace: Workspace; local: boolean }) {
  const repos = workspace.repos ?? [];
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

  async function importFolder() {
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked === "string") await run(() => api.addRepo(workspace.id, { path: picked }));
  }

  const outside = outsideOf(workspace);

  return (
    <Section title="Repositories">
      <div className="flex flex-col items-start gap-3">
        {outside && <BringIn {...outside} onBringIn={() => void run(() => api.bringIn(workspace.id))} />}
        {repos.length === 0 ? (
          <p data-empty className="w-full rounded-xl bg-card px-4 py-3.5 text-[13px] text-text-muted">
            No repositories here yet.
          </p>
        ) : (
          <ul aria-label="Repositories" className="w-full rounded-xl bg-card px-4 [&>*+*]:border-t [&>*+*]:border-hairline">
            {repos.map((repo) => (
              <RepoRow
                key={repo.key}
                repo={repo}
                onRetry={() =>
                  void run(async () => {
                    if (isLink(repo)) return api.bringIn(workspace.id, repo.key);
                    const tried = await api.retryRepo(workspace.id, repo.key);
                    // Its folder still holds the other one: nothing was copied, and the button says why.
                    if (tried.error === OTHER_REPOSITORY) throw new Error(`The other repository is still in ${repo.name}'s folder. Move it first.`);
                  })
                }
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
          have={repos.flatMap((repo) => [repo.key, ...repo.also])}
          onAdd={add}
          onImportFolder={local ? () => void importFolder() : undefined}
        />
      </div>
    </Section>
  );
}

function RepoRow({ repo, onRetry, onRemove }: { repo: WorkspaceRepo; onRetry: () => void; onRemove: () => void }) {
  const state = stateOf(repo);
  const why = problemText(repo);
  // Git's own words, for whoever wants them, under the plain ones.
  const said = problemDetail(repo);
  const Glyph = repo.origin === "cloned" ? GitBranchIcon : FolderIcon;
  // A copy that failed is copied again; a folder that couldn't come in is tried again.
  const retry = isCopy(repo) ? repo.state === "no-access" || repo.state === "missing" : repo.state === "ready" && Boolean(repo.error);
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
        {why ? (
          <span className="line-clamp-2 text-[12px] leading-4 text-text-muted" title={said ? `${why}\n${said}` : why}>
            {why}
          </span>
        ) : (
          <DetailLine {...detail} />
        )}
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

/**
 * Over the repositories of a workspace from before, while something of it is outside its folder: what bringing it
 * in does, and the button that does it, or how far the copies are.
 */
function BringIn({ waiting, copying, failed, onBringIn }: { waiting: number; copying: number; failed: number; onBringIn: () => void }) {
  const folders = (n: number) => (n === 1 ? "1 folder" : `${n} folders`);
  // Every folder left tried and failed: each row says why and has its own Try again.
  const stuck = !copying && waiting > 0 && failed === waiting;
  const one = waiting <= 1;
  const title = copying
    ? `Copying ${folders(copying)} into this workspace…`
    : stuck
      ? `${folders(waiting)} couldn’t be brought in`
      : waiting
        ? `${folders(waiting)} still outside this workspace`
        : "Chats here still start outside this workspace";
  const detail = copying
    ? "Chats keep working in the original folders until each copy is done."
    : stuck
      ? `Chats keep working in the original ${one ? "folder" : "folders"}. Fix what’s below, then try again.`
      : one
        ? "Bring it in to work on a copy inside the workspace. New chats start there; earlier ones keep working where they were. The original stays as it is, with any changes not yet committed."
        : "Bring them in to work on copies inside the workspace. New chats start there; earlier ones keep working where they were. The originals stay as they are, with any changes not yet committed.";
  return (
    <div data-bring-in className="flex w-full items-start gap-3 rounded-xl bg-card px-4 py-3.5">
      <FolderInputIcon className="mt-0.5 size-4 shrink-0 text-icon" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-[13px] font-medium">{title}</span>
        <span className="text-[12px] leading-4 text-text-muted">{detail}</span>
      </div>
      {copying ? (
        <LoaderCircleIcon aria-label="Copying" className="mt-0.5 size-4 shrink-0 animate-spin text-icon" />
      ) : stuck ? null : (
        <Button size="sm" variant="secondary" onClick={onBringIn}>
          Bring in
        </Button>
      )}
    </div>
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
