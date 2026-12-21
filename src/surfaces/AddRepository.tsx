// "Add repository", under a workspace's repositories in its dialog (WorkspaceDialog.tsx, WorkspaceRepos.tsx): one
// field that searches the person's GitHub repositories and their organizations' through their own GitHub CLI, or
// takes an address to copy from; several can be picked and added at once. Without GitHub CLI, or signed out, the
// field takes an address and a line says how to search. A folder on this Mac is copied in from the last row. It opens
// in place of its button, in the section, so it never covers the dialog or leaves it.
import { CheckIcon, FolderIcon, GitBranchIcon, LoaderCircleIcon, PlusIcon, RotateCwIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, IconButton, PopupSearch } from "../chrome/kit";
import * as api from "../lib/api";
import type { GithubRepo, GithubRepos, RepoSource } from "../lib/protocol";
import { asksGithub, besides, failedLine, isAddress, keyOf, matching } from "../lib/repoFinder";

/** What a source that wasn't added says, for the list under the field. */
export type AddFailure = { source: RepoSource; problem: string };

type Row = { kind: "address"; url: string } | { kind: "repo"; repo: GithubRepo; more: boolean } | { kind: "folder" };

/** What the last open found, per machine: drawn at once the next time, while it is asked again. */
const known = new Map<string, GithubRepos>();

const plain = (failure: unknown) => String(failure instanceof Error ? failure.message : failure).replace(/^Error:\s*/, "");

export function AddRepository({
  workspaceId,
  envId,
  have,
  onAdd,
  onImportFolder,
}: {
  /** The workspace whose machine copies them, and whose GitHub CLI lists them; none for one being made. */
  workspaceId?: string | undefined;
  /** For one being made, the machine it will be on: this Mac when none. */
  envId?: string | undefined;
  /** The keys of the repositories it has already: shown as there, not to pick again. */
  have: string[];
  /** Adds them in order; what wasn't added comes back with why. */
  onAdd: (sources: RepoSource[]) => Promise<AddFailure[]>;
  /** Picks a folder on this Mac to copy in; none for a workspace on another machine. */
  onImportFolder?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [picked, setPicked] = useState<Map<string, GithubRepo>>(new Map());
  const [github, setGithub] = useState<GithubRepos | null>(() => known.get(workspaceId ?? `env:${envId ?? ""}`) ?? null);
  const [reading, setReading] = useState(false);
  const [found, setFound] = useState<{ query: string; repos: GithubRepo[] | null; error: string | null } | null>(null);
  const [adding, setAdding] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // Past the first render: the button takes the focus back when the panel goes, as a popover's trigger would.
  const settled = useRef(false);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  // Which opening of the panel this is: an add started in an earlier one leaves this one alone.
  const opening = useRef(0);
  const machine = workspaceId ?? `env:${envId ?? ""}`;

  async function read(refresh: boolean) {
    setReading(true);
    try {
      const answer = await api.githubRepos(workspaceId, refresh, envId);
      known.set(machine, answer);
      setGithub(answer);
    } catch {
      // A machine whose Crew doesn't know GitHub yet: the field takes an address, as it did.
      setGithub(null);
    } finally {
      setReading(false);
    }
  }

  const ready = github?.status.state === "ready";
  const needle = query.trim();
  const here = new Set(have.map(keyOf));
  const own = ready ? matching(github.repos, needle) : [];
  const asking = ready && asksGithub(needle, own.length, github.truncated.length > 0);

  // GitHub is asked a beat after the typing stops, for what the person's own list doesn't have.
  useEffect(() => {
    if (!open || !asking) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setFound({ query: needle, repos: null, error: null });
      api.githubSearch(needle, workspaceId, envId).then(
        (repos) => !cancelled && setFound({ query: needle, repos, error: null }),
        (error) => !cancelled && setFound({ query: needle, repos: [], error: plain(error) }),
      );
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, asking, needle, workspaceId, envId]);

  const more = asking && found?.query === needle ? besides(found.repos ?? [], own) : [];
  const searching = asking && (found?.query !== needle || found.repos === null);
  // Signed out or without GitHub CLI, whatever is typed is an address to try; not while the first answer is awaited.
  const address = needle && (isAddress(needle) || (!ready && !(reading && !github))) ? needle : null;
  const rows: Row[] = [
    ...(address ? [{ kind: "address" as const, url: address }] : []),
    ...own.map((repo) => ({ kind: "repo" as const, repo, more: false })),
    ...more.map((repo) => ({ kind: "repo" as const, repo, more: true })),
    ...(onImportFolder ? [{ kind: "folder" as const }] : []),
  ];
  const active = Math.min(cursor, Math.max(0, rows.length - 1));
  const isHere = (repo: GithubRepo) => here.has(keyOf(repo.url));

  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  useEffect(() => {
    if (open) {
      search.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: "nearest" });
    } else if (settled.current) trigger.current?.focus();
    settled.current = true;
  }, [open]);

  const start = () => {
    opening.current += 1;
    setQuery("");
    setCursor(0);
    setPicked(new Map());
    setProblems([]);
    setFound(null);
    void read(false);
    setOpen(true);
  };

  const toggle = (repo: GithubRepo) => {
    if (isHere(repo)) return;
    setProblems([]);
    setPicked((prev) => {
      const next = new Map(prev);
      const id = repo.fullName.toLowerCase();
      if (next.has(id)) next.delete(id);
      else next.set(id, repo);
      return next;
    });
  };

  async function add(sources: RepoSource[]) {
    if (!sources.length || adding) return;
    setAdding(true);
    setProblems([]);
    const mine = opening.current;
    try {
      const failed = await onAdd(sources);
      const same = opening.current === mine;
      if (same) {
        const left = new Set(failed.map((one) => one.source.url));
        setPicked((prev) => new Map([...prev].filter(([, repo]) => left.has(repo.url))));
        if (failed.length === 0) setOpen(false);
      }
      if (failed.length > 0) {
        setProblems(failed.map(({ source, problem }) => (sources.length > 1 || !same ? `${nameOf(source)}: ${problem}` : problem)));
      }
    } finally {
      setAdding(false);
    }
  }

  const choose = (at: number) => {
    const row = rows[at];
    if (!row) return;
    if (row.kind === "repo") toggle(row.repo);
    else if (row.kind === "address") void add([{ url: row.url }]);
    else {
      setOpen(false);
      onImportFolder?.();
    }
  };

  const addPicked = () => void add([...picked.values()].map((repo) => ({ url: repo.url })));

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      // The dialog's Escape waits for this one: it clears the search, else it closes the panel.
      event.preventDefault();
      event.stopPropagation();
      if (query) {
        setQuery("");
        setCursor(0);
      } else setOpen(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setCursor(Math.max(0, Math.min(rows.length - 1, active + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if ((event.metaKey || event.ctrlKey) && picked.size) addPicked();
      else choose(active);
    }
  };

  const placeholder = ready ? "Search your repositories or paste an address" : "Paste a repository address";
  const rowClass = (at: number) =>
    `flex w-full items-center gap-2.5 rounded-lg px-2 text-left outline-none select-none ${at === active ? "bg-hover" : ""}`;
  const firstMore = rows.findIndex((row) => row.kind === "repo" && row.more);
  const folderAt = rows.findIndex((row) => row.kind === "folder");

  if (!open)
    return (
      <Button ref={trigger} size="sm" icon={PlusIcon} onClick={start}>
        Add repository
      </Button>
    );

  return (
    <div
      ref={panel}
      role="group"
      aria-label="Add repository"
      onKeyDown={keys}
      className="flex max-h-[380px] w-full flex-col overflow-hidden rounded-xl bg-surface ring-1 ring-border-strong"
    >
      <PopupSearch
        ref={search}
        value={query}
        placeholder={placeholder}
        aria-label={placeholder}
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={rows.length ? `${listId}-${active}` : undefined}
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(0);
          setProblems([]);
        }}
        onClear={() => {
          setQuery("");
          search.current?.focus();
        }}
      />
      {github && !ready && <Enable state={github.status.state} busy={reading} onCheck={() => void read(true)} />}
      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-label="Repositories to add"
        aria-multiselectable
        className="min-h-0 flex-1 overflow-y-auto p-1.5 outline-none"
      >
        {ready && own.length === 0 && more.length === 0 && !address && (
          <p className="px-2 py-5 text-center text-[12.5px] text-text-muted">
            {searching ? "Searching GitHub…" : needle ? "No matches" : "You don’t have any repositories on GitHub yet."}
          </p>
        )}
        {!github && reading && (
          <p className="flex items-center justify-center gap-2 px-2 py-5 text-[12.5px] text-text-muted">
            <LoaderCircleIcon className="size-3.5 animate-spin" /> Reading your GitHub repositories…
          </p>
        )}
        {rows.map((row, at) => (
          <RowAt key={row.kind === "repo" ? row.repo.fullName : row.kind} at={at} first={at === firstMore} folder={at === folderAt && at > 0}>
            {row.kind === "address" && (
              <div
                id={`${listId}-${at}`}
                data-index={at}
                role="option"
                aria-selected={at === active}
                onMouseMove={() => setCursor(at)}
                onClick={() => choose(at)}
                className={`${rowClass(at)} min-h-11 py-1.5`}
              >
                <span className="grid size-5 shrink-0 place-items-center text-icon">
                  {adding && !picked.size ? <LoaderCircleIcon className="size-4 animate-spin" /> : <GitBranchIcon className="size-4" />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[13px] leading-[18px]">Copy from this address</span>
                  <span className="truncate text-[11.5px] leading-4 text-text-muted" title={row.url}>
                    {row.url}
                  </span>
                </span>
              </div>
            )}
            {row.kind === "repo" && (
              <RepoOption
                id={`${listId}-${at}`}
                at={at}
                repo={row.repo}
                active={at === active}
                here={isHere(row.repo)}
                picked={picked.has(row.repo.fullName.toLowerCase())}
                onHover={() => setCursor(at)}
                onPick={() => choose(at)}
              />
            )}
            {row.kind === "folder" && (
              <div
                id={`${listId}-${at}`}
                data-index={at}
                role="option"
                aria-selected={at === active}
                onMouseMove={() => setCursor(at)}
                onClick={() => choose(at)}
                className={`${rowClass(at)} min-h-9 py-1.5`}
              >
                <span className="grid size-5 shrink-0 place-items-center self-start pt-0.5 text-icon">
                  <FolderIcon className="size-4" />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-[13px]">Import a folder…</span>
                  <span className="text-[11.5px] leading-4 text-text-muted">Crew copies it in. Changes not yet committed stay only in the folder.</span>
                </span>
              </div>
            )}
          </RowAt>
        ))}
        {ready && searching && (own.length > 0 || address) && (
          <p className="flex items-center gap-2 px-2 pt-2 pb-1 text-[11.5px] text-text-muted">
            <LoaderCircleIcon className="size-3 animate-spin" /> Searching GitHub…
          </p>
        )}
        {ready && found?.query === needle && found.error && (
          <p className="px-2 pt-2 pb-1 text-[11.5px] leading-4 text-warning">GitHub search didn’t answer: {found.error}</p>
        )}
      </div>
      {ready && github.failed.length > 0 && (
        <div className="flex shrink-0 flex-col gap-0.5 border-t border-hairline px-3 py-2">
          {github.failed.map((one) => (
            <p key={one.owner} className="line-clamp-2 text-[11.5px] leading-4 text-warning" title={one.error}>
              {failedLine(one)}
            </p>
          ))}
        </div>
      )}
      {problems.length > 0 && (
        <div
          data-error
          role="alert"
          className="flex max-h-24 flex-col gap-0.5 overflow-y-auto border-t border-hairline px-3 py-2 text-[12px] leading-4 text-danger"
        >
          {problems.map((problem, at) => (
            <span key={at}>{problem}</span>
          ))}
        </div>
      )}
      <div className="flex h-12 shrink-0 items-center gap-1 border-t border-hairline pr-2 pl-3">
        {ready && (
          <>
            <span className="min-w-0 truncate text-[12px] text-text-muted" title={github.status.login ?? undefined}>
              {github.status.login ? `Signed in to GitHub as ${github.status.login}` : "Signed in to GitHub"}
            </span>
            <IconButton
              icon={RotateCwIcon}
              label="Refresh the list"
              className={`size-7 ${reading ? "animate-spin" : ""}`}
              disabled={reading}
              onClick={() => void read(true)}
            />
          </>
        )}
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        {ready && (
          <Button size="sm" variant="primary" loading={adding && picked.size > 0} disabled={picked.size === 0} onClick={addPicked}>
            {picked.size > 1 ? `Add ${picked.size}` : "Add"}
          </Button>
        )}
      </div>
    </div>
  );
}

/** A row of the list, with the heading over GitHub's results and the line over "Import a folder…". */
function RowAt({ at, first, folder, children }: { at: number; first: boolean; folder: boolean; children: ReactNode }) {
  return (
    <>
      {first && <p className={`px-2 pb-1 text-[11.5px] font-medium text-text-muted ${at > 0 ? "pt-3" : "pt-1"}`}>More on GitHub</p>}
      {folder && <div role="separator" className="mx-2 my-1 border-t border-hairline" />}
      {children}
    </>
  );
}

function RepoOption({
  id,
  at,
  repo,
  active,
  here,
  picked,
  onHover,
  onPick,
}: {
  id: string;
  at: number;
  repo: GithubRepo;
  active: boolean;
  here: boolean;
  picked: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  const [owner, name] = splitName(repo.fullName);
  const line = here ? "Already in this workspace" : repo.description;
  return (
    <div
      id={id}
      data-index={at}
      data-repo-option={repo.fullName}
      role="option"
      aria-selected={picked || here}
      aria-disabled={here || undefined}
      onMouseMove={onHover}
      onClick={onPick}
      className={`flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none select-none ${active ? "bg-hover" : ""} ${here ? "opacity-60" : ""}`}
    >
      <span
        aria-hidden
        className={`grid size-4 shrink-0 place-items-center rounded-[5px] transition-colors ${picked || here ? "bg-accent text-inverse" : "shadow-[inset_0_0_0_1.5px_var(--color-border-strong)]"}`}
      >
        {(picked || here) && <CheckIcon className="size-3" strokeWidth={3} />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate text-[13px] leading-[18px]" title={repo.fullName}>
            <span className="text-text-muted">{owner}/</span>
            {name}
          </span>
          {repo.private && <span className="shrink-0 text-[11px] text-text-muted">Private</span>}
        </span>
        {line && (
          <span className="truncate text-[11.5px] leading-4 text-text-muted" title={line}>
            {line}
          </span>
        )}
      </span>
    </div>
  );
}

/** How to search from here: install GitHub CLI and sign in, only sign in, or wait for GitHub to answer. */
function Enable({ state, busy, onCheck }: { state: string; busy: boolean; onCheck: () => void }) {
  const code = (text: string) => <code className="rounded bg-card px-1 py-px font-mono text-[11px] whitespace-nowrap text-text">{text}</code>;
  return (
    <p className="flex items-baseline gap-2 border-b border-hairline px-3 py-2.5 text-[12px] leading-[17px] text-text-muted">
      <span className="min-w-0 flex-1">
        {state === "unreachable" ? (
          <>Crew couldn’t reach GitHub. Check your internet connection, or paste an address.</>
        ) : state === "missing" ? (
          <>To search your GitHub repositories here, install GitHub CLI and run {code("gh auth login")} in Terminal.</>
        ) : (
          <>To search your GitHub repositories here, run {code("gh auth login")} in Terminal.</>
        )}
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={onCheck}
        className="shrink-0 font-medium text-text outline-none hover:opacity-80 focus-visible:underline disabled:opacity-50"
      >
        {busy ? "Checking…" : "Check again"}
      </button>
    </p>
  );
}

function splitName(fullName: string): [string, string] {
  const at = fullName.indexOf("/");
  return at < 0 ? ["", fullName] : [fullName.slice(0, at), fullName.slice(at + 1)];
}

/** A source by the name it is known by: `owner/name` for GitHub, the address otherwise. */
function nameOf(source: RepoSource): string {
  const url = source.url ?? source.path ?? "";
  const github = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(url);
  return github?.[1] ?? url;
}
