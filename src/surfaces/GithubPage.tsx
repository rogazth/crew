// "From GitHub" in "New workspace" (NewWorkspace.tsx): over the sheet, a field that searches the person's repositories
// or takes a link, and the list. A press puts one in the workspace and another takes it out; Done goes back to it.
// Settings has its own way to add them to a workspace that exists (AddRepository.tsx), over the same list.
import { CheckIcon, ChevronLeftIcon, GitBranchIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { InkButton, Pill, RoundButton } from "../chrome/glass";
import { useGithubRepos } from "../hooks/useGithubRepos";
import { addressOf } from "../lib/newWorkspace";
import type { GithubRepo } from "../lib/protocol";
import { failedLine, keyOf } from "../lib/repoFinder";

type Row = { kind: "link"; url: string } | { kind: "repo"; repo: GithubRepo; more: boolean };

export function GithubPage({
  envId,
  have,
  onAdd,
  onRemove,
  onClose,
}: {
  /** The machine the workspace will be on, whose GitHub CLI lists them. */
  envId: string;
  /** The keys of what the workspace has already. */
  have: string[];
  /** Puts one in; why not, or null once it is there. */
  onAdd: (url: string) => Promise<string | null>;
  onRemove: (url: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  // The row the keys are on; none until they, the pointer or a search pick one.
  const [cursor, setCursor] = useState(-1);
  const [problem, setProblem] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const { github, ready, reading, read, own, more, searching, searchError, address } = useGithubRepos({ envId, open: true, query });
  const needle = query.trim();
  const here = new Set(have.map(keyOf));
  const rows: Row[] = [
    ...(address ? [{ kind: "link" as const, url: address }] : []),
    ...own.map((repo) => ({ kind: "repo" as const, repo, more: false })),
    ...more.map((repo) => ({ kind: "repo" as const, repo, more: true })),
  ];
  const active = Math.min(cursor, rows.length - 1);
  const firstMore = rows.findIndex((row) => row.kind === "repo" && row.more);

  useEffect(() => {
    search.current?.focus({ preventScroll: true });
    // Once, as it opens. A list drawn from the last time is asked again under it: a repository made since is there.
    void read(github !== null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const type = (text: string) => {
    setQuery(text);
    setCursor(text.trim() ? 0 : -1);
    setProblem(null);
  };

  async function choose(row: Row | undefined) {
    if (!row) return;
    setProblem(null);
    if (row.kind === "repo" && here.has(keyOf(row.repo.url))) return onRemove(row.repo.url);
    const refused = await onAdd(row.kind === "repo" ? row.repo.url : row.url);
    if (refused) setProblem(refused);
    // A link was the one thing they came for: back to the workspace, where it shows.
    else if (row.kind === "link") onClose();
  }

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      // The dialog's Escape waits for this one: it clears the search, else it goes back.
      event.preventDefault();
      event.stopPropagation();
      if (query) type("");
      else onClose();
    } else if (event.target !== search.current) return;
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = Math.max(0, Math.min(rows.length - 1, active + (event.key === "ArrowDown" ? 1 : -1)));
      setCursor(next);
      list.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      void choose(rows[active]);
    }
  };

  const placeholder = ready || (!github && reading) ? "Search, or paste a link" : "Paste a link";
  return (
    <div role="group" aria-label="From GitHub" onKeyDown={keys} className="crew-glass-page absolute inset-0 z-20 flex flex-col px-[22px] pt-4 pb-5">
      <div className="mb-2 -ml-2 flex shrink-0 items-center gap-2">
        <RoundButton icon={ChevronLeftIcon} label="Back" onClick={onClose} />
        <input
          ref={search}
          value={query}
          placeholder={placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          spellCheck={false}
          onChange={(event) => type(event.target.value)}
          className="h-9 min-w-0 flex-1 rounded-full bg-surface/70 px-3.5 text-[13.5px] ring-1 ring-hairline outline-none"
        />
      </div>
      <div
        ref={list}
        // A press on a row leaves the keys on the field.
        onMouseDown={(event) => event.target instanceof Element && event.target.closest("[role=option]") && event.preventDefault()}
        className="crew-glass-scroll -mx-[11px] mb-3 min-h-0 flex-1 overflow-y-auto"
      >
        <div id={listId} role="listbox" aria-label="Repositories" aria-multiselectable>
          {rows.map((row, at) => {
            const props = { id: `${listId}-${at}`, at, active: at === active, onHover: () => setCursor(at), onPick: () => void choose(row) };
            if (row.kind === "link")
              return <Option key="link" {...props} on={false} name={addressOf(row.url).split("/").slice(-2).join("/")} line={row.url} />;
            const { repo } = row;
            return (
              <div key={repo.fullName} role="presentation">
                {at === firstMore && <p className="pt-3 pb-1 pl-[38px] text-[12px] font-medium text-text-muted">More on GitHub</p>}
                <Option
                  {...props}
                  repo={repo.fullName}
                  on={here.has(keyOf(repo.url))}
                  name={repo.fullName}
                  line={repo.description ?? ""}
                />
              </div>
            );
          })}
        </div>
        {!github && reading && (
          <Note>
            <LoaderCircleIcon className="mx-auto mb-2 size-4 animate-spin" />
            Finding your repositories
          </Note>
        )}
        {github && !ready && !address && (
          <Note>
            <SignIn state={github.status.state} />
            <Pill className="mt-3.5" disabled={reading} onClick={() => void read(true)}>
              {reading ? "Checking" : "Check again"}
            </Pill>
          </Note>
        )}
        {ready && !rows.length && !searching && (
          <Note>{needle ? `Nothing called “${needle}”. You can also paste a link.` : "You don’t have any repositories on GitHub yet."}</Note>
        )}
        {searching && (
          <p className="flex items-center gap-2 py-2 pl-[38px] text-[12px] text-text-muted">
            <LoaderCircleIcon className="size-3 animate-spin" /> Searching GitHub
          </p>
        )}
        {ready && github && !needle && github.failed.length > 0 && (
          <div className="flex flex-col gap-1 pt-3 pr-[11px] pb-1 pl-[38px] text-[12px] leading-4 text-text-muted">
            {github.failed.map((one) => (
              <p key={one.owner} title={one.error}>
                {failedLine(one)}
              </p>
            ))}
          </div>
        )}
      </div>
      {(problem ?? searchError) && (
        <p data-error role="alert" className="mb-2.5 line-clamp-3 shrink-0 text-[12.5px] leading-[17px] break-words text-danger">
          {problem ?? `GitHub’s search didn’t answer: ${searchError}`}
        </p>
      )}
      <InkButton onClick={onClose}>Done</InkButton>
    </div>
  );
}

/** One of the list: what it is called, a line about it, and a check once the workspace has it. */
function Option({
  id,
  at,
  repo,
  name,
  line,
  active,
  on,
  onHover,
  onPick,
}: {
  id: string;
  at: number;
  repo?: string;
  name: string;
  line: string;
  active: boolean;
  on: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={on}
      data-index={at}
      data-repo-option={repo}
      onMouseMove={onHover}
      onClick={onPick}
      className={`flex min-h-[46px] items-center gap-[11px] rounded-xl px-[11px] py-1 ${active ? "bg-hover" : ""}`}
    >
      <GitBranchIcon className="size-4 shrink-0 text-icon" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13.5px] leading-[19px] font-medium" title={name}>
          {name}
        </span>
        {line && (
          <span className="truncate text-[12px] leading-[17px] text-text-muted" title={line}>
            {line}
          </span>
        )}
      </span>
      {on && <CheckIcon className="size-4 shrink-0 text-icon" />}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <div className="px-8 pt-9 pb-4 text-center text-[13px] leading-[19px] text-balance text-text-muted">{children}</div>;
}

/** How to have the list: sign in, with GitHub's own tool first where it is missing, or wait for GitHub to answer. */
function SignIn({ state }: { state: string }) {
  const command = <code className="rounded bg-text/6 px-1 py-px font-mono text-[12px] whitespace-nowrap text-text">gh auth login</code>;
  if (state === "unreachable") return <p>Crew couldn’t reach GitHub. Check your connection, or paste a link above.</p>;
  if (state === "missing") return <p>To see your repositories, install GitHub CLI and run {command} in Terminal. Or paste a link above.</p>;
  return <p>To see your repositories, run {command} in Terminal. Or paste a link above.</p>;
}
