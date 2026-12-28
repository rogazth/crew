import { useEffect, type ReactNode } from "react";
import { Button } from "../../../kit/Button";
import { Note } from "../../../kit/Note";
import { PickList, type Choice } from "../../../kit/PickList";
import { Spinner } from "../../../kit/Signal";
import { addressOf, gitOf, keyOf, type Git } from "../../../lib/newWorkspace";
import type { GithubRepo, RepoSource } from "../../../lib/protocol";
import { failedLine, matching } from "../../../lib/repoFinder";
import { useGits } from "../../../state/gitAccounts";
import { connectGit, leaveGit, useJoined, useNameAmong } from "../../../state/gitConnect";
import { AnotherGit } from "../git/AnotherGit";
import { ConnectGit, GitAccounts, InstallTool } from "../git/ConnectGit";
import { GitMark } from "../git/GitMark";
import { landGithub, openGithub, readGithub, typeInGithub, useGithub, type Github } from "./github";
import { INSIDE, goInto, goToList, startAtList, stepOut, useInside } from "./inside";
import { useRepositories } from "./repositories";

/** What a page to add from does with what it finds. */
export type AddFromProps = {
  /** The machine it looks on. */
  envId: string;
  has: (source: RepoSource) => boolean;
  /** Picks are only chosen here, and whoever draws what is around puts them in: these are. What is in already can't be picked. Without it, each pick is in
   *  or out at once. */
  chosen?: (source: RepoSource) => boolean;
  /** Then, with Enter: on with what was chosen. */
  onGo?: () => void;
  /** Puts it in, or takes it out. */
  onToggle: (source: RepoSource) => void;
  /** Something else is being looked for: what was said of the last pick is past. */
  onLook: () => void;
};

/** One of its pages, for whoever draws what is around it. */
export type RepositoryPage = {
  at: string;
  /** Null: the list itself, which is called what it is for. */
  title: string | null;
  /** It is come back to. */
  back: boolean;
  /** Out of it, to the one before. Null: out of the list. */
  onBack: (() => void) | null;
  children: ReactNode;
};

type FromRepositoryProps = AddFromProps & { onAdd: (source: RepoSource) => Promise<boolean>; onDone: () => void; children: (page: RepositoryPage) => ReactNode };

/** The person's repositories, the rest of GitHub when they search, or a link of any git. A pick puts one in, another takes it out. */
export function FromRepository({ envId, onDone, onAdd, children, ...pick }: FromRepositoryProps) {
  const { path, back } = useInside();
  const ready = useGithub((github) => github.answer?.status.state === "ready");
  useEffect(() => openGithub(envId), [envId]);
  // Connecting an account goes on while a link is typed or another page is seen, and no longer than all of this.
  useEffect(
    () => () => {
      leaveGit(envId);
      useGits.getState().ways?.leave();
      startAtList();
    },
    [envId],
  );
  // Connected, there is something to pick from.
  useEffect(() => {
    if (ready) goToList();
  }, [ready]);
  const at = path.at(-1);
  // What the person was asked for there waits no longer than it is open, whatever took them out of it.
  useEffect(() => (at === "another" ? () => useGits.getState().ways?.leave() : undefined), [at]);
  const page = (title: string | null, body: ReactNode) =>
    children({
      at: `${path.length} ${at ?? "list"}`,
      title,
      back,
      onBack: at === undefined ? null : () => void stepOut(),
      children: body,
    });
  switch (at) {
    case "accounts":
      return page(INSIDE.accounts, <GitAccounts envId={envId} />);
    case "tool":
      return page(
        INSIDE.tool,
        <InstallTool
          envId={envId}
          onInstall={() => {
            stepOut();
            void connectGit(envId, { tool: true, land: landGithub });
          }}
        />,
      );
    case "another":
      return page(INSIDE.another, <AnotherGit />);
    default:
      return page(null, <Listed envId={envId} onDone={onDone} onAdd={onAdd} {...pick} />);
  }
}

function Listed({ envId, has, chosen, onToggle, onAdd, onLook, onDone }: AddFromProps & Pick<FromRepositoryProps, "onAdd" | "onDone">) {
  const { github, accounts, ways, linked, connecting, waits, unlinked, ready, link, own, more, searching } = useRepositories(envId);
  const { query, answer, old, found } = github;
  const heading = useOwnHeading(envId, answer?.status.login ?? null);
  const unconnected = !connecting && !ready && !old;
  // They may have signed in somewhere else meanwhile, or be online again.
  useEffect(() => {
    if (!unconnected) return;
    const look = () => void readGithub(true);
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [unconnected]);

  const marksOf = (url: string) => (chosen ? { on: chosen({ url }), said: has({ url }) ? "Added" : undefined, off: has({ url }) } : { on: has({ url }) });
  // Each repository once, under the first that has it.
  const seen = new Set<string>();
  const group = (repos: GithubRepo[], heading: string, git: Git | null, anyone = false) => {
    const fresh = repos.filter(({ url }) => !seen.has(keyOf(url)) && seen.add(keyOf(url)));
    // Whose it is tells them apart only when there are several.
    const several = anyone || new Set(fresh.map((repo) => repo.fullName.split("/")[0])).size > 1;
    const mark = <GitMark of={git ?? "other"} size={13} />;
    return fresh.map(({ fullName, description, url }, at): Choice => {
      const [owner, name] = [fullName.split("/").slice(0, -1).join("/"), fullName.split("/").at(-1)!];
      return { id: url, name, beside: several ? owner : null, line: description, ...marksOf(url), ...(at === 0 && { heading, mark }) };
    });
  };
  const choices: Choice[] = link
    ? [{ ...(chosen && marksOf(link)), id: link, icon: { logo: <GitMark of={gitOf(link) ?? "other"} size={16} /> }, name: addressOf(link).split("/").at(-1)!, line: addressOf(link) }]
    : [...accounts.flatMap(({ git, host, who, repos }) => group(matching(repos, query), `${who} on ${git ?? host}`, git)), ...group(own, heading, "GitHub"), ...group(more, "More on GitHub", "GitHub", true)];

  // A link was the one thing they came for.
  const add = async (url: string) => (await onAdd({ url })) && onDone();

  // Whether there is an account is not known yet: nothing is put where it would have to move from.
  if (waits) return <Wait>Finding your repositories</Wait>;

  return (
    <PickList
      label="Repositories"
      hint={ready || linked ? "Search, or paste a link" : unlinked ? "Or paste a link" : "Paste a link"}
      query={query}
      onQuery={(text) => {
        onLook();
        typeInGithub(text);
      }}
      view={query}
      choices={choices}
      several
      onPick={(url, again) => !(chosen && again) && void (link ? add(url) : onToggle({ url }))}
      above={(unlinked || connecting) && <ConnectGit envId={envId} />}
    >
      {!link && !unlinked && (
        <>
          <GithubNote {...{ answer, searching }} unfound={found?.query === query.trim() ? found.failure : null} query={query.trim()} none={choices.length === 0} />
          {ways && !connecting && (
            <Button small look="quiet" icon="plus" className="self-start" onClick={() => goInto("accounts")}>
              Connect another
            </Button>
          )}
        </>
      )}
    </PickList>
  );
}

/** Whose repositories they are and how Crew got to them, once, over them. The account is the machine's own, so it says which where there are several. */
function useOwnHeading(envId: string, login: string | null): string {
  const machine = useNameAmong(envId);
  const joined = useJoined(envId);
  if (!login) return machine ? `GitHub on ${machine}` : "GitHub";
  // Whoever connected it here never heard of the tool.
  if (joined) return `${login} on GitHub${machine ? `, ${machine}` : ""}`;
  return `${login} from GitHub CLI${machine ? ` on ${machine}` : ""}`;
}

type GithubNoteProps = Pick<Github, "answer"> & { query: string; searching: boolean; unfound: string | null; none: boolean };

/** What the list can't say with its rows: why it is empty, what it waits for, and whose repositories are missing. */
function GithubNote({ answer, query, searching, unfound, none }: GithubNoteProps) {
  if (searching) return <Wait>Searching GitHub</Wait>;
  if (unfound) return <Note>GitHub’s search didn’t answer. {unfound}</Note>;
  if (none) return (query || answer) && <Note>{query ? `Nothing called “${query}”. You can also paste a link.` : "You don’t have any repositories on GitHub yet."}</Note>;
  if (query || !answer?.failed.length) return null;
  return (
    <Note>
      {answer.failed.map((one) => (
        <p key={one.owner} title={one.error}>
          {failedLine(one)}
        </p>
      ))}
    </Note>
  );
}

function Wait({ children }: { children: string }) {
  return (
    <Note>
      <span data-waits="" className="flex items-center gap-2 text-t3">
        <Spinner />
        {children}
      </span>
    </Note>
  );
}
