import { useEffect } from "react";
import { Note } from "../../../kit/Note";
import { PickList, type Choice } from "../../../kit/PickList";
import { Spinner } from "../../../kit/Signal";
import { addressOf, isGithub } from "../../../lib/newWorkspace";
import type { GithubRepo, RepoSource } from "../../../lib/protocol";
import { failedLine } from "../../../lib/repoFinder";
import { leaveGit, useGitConnects } from "../../../state/gitConnect";
import { machineName } from "../../../state/machines";
import { ConnectGit, OtherGits } from "../git/ConnectGit";
import { GitAccount } from "../git/GitAccount";
import { githubView, landGithub, openGithub, readGithub, typeInGithub, useGithub, type Github } from "./github";

/** What a page to add from does with what it finds. */
export type AddFromProps = {
  /** The machine it looks on. */
  envId: string;
  has: (source: RepoSource) => boolean;
  /** Puts it in, or takes it out. */
  onToggle: (source: RepoSource) => void;
  /** Something else is being looked for: what was said of the last pick is past. */
  onLook: () => void;
};

/** The person's repositories, the rest of GitHub when they search, or a link they paste. A pick puts one in, another takes it out. */
export function FromGithub({ envId, has, onToggle, onAdd, onLook, onDone }: AddFromProps & { onAdd: (source: RepoSource) => Promise<boolean>; onDone: () => void }) {
  const github = useGithub();
  useEffect(() => openGithub(envId), [envId]);
  // Connecting an account goes on while a link is typed, and no longer than this page.
  useEffect(() => () => leaveGit(envId), [envId]);

  const { query, answer, reading, failure, old, found } = github;
  const { ready, link, own, more, searching } = githubView(github);
  const connecting = useGitConnects((state) => state[envId] !== undefined);
  const unconnected = !connecting && !ready && !old;
  // They may have signed in somewhere else meanwhile, or be online again.
  useEffect(() => {
    if (!unconnected) return;
    const look = () => void readGithub(true);
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [unconnected]);
  // Whose it is tells them apart only when there are several.
  const several = new Set([...(answer?.repos ?? []), ...more].map((repo) => repo.fullName.split("/")[0])).size > 1;
  const row = ({ fullName, description, url }: GithubRepo): Choice => {
    const [owner, name] = fullName.split("/");
    return { id: url, icon: "github", name: name!, beside: several ? owner : null, line: description, on: has({ url }) };
  };
  const choices: Choice[] = link
    ? [{ id: link, icon: isGithub(link) ? "github" : "link", name: addressOf(link).split("/").at(-1)!, line: addressOf(link) }]
    : [...own.map(row), ...more.map((repo, at) => ({ ...row(repo), ...(at === 0 && { heading: "More on GitHub" }) }))];

  // A link was the one thing they came for.
  const add = async (url: string) => (await onAdd({ url })) && onDone();

  // Whether there is an account is not known yet: nothing is put where it would have to move from.
  if (!answer && !failure && !old && !connecting) return <Wait>Finding your repositories</Wait>;
  // With none to list from, connecting one comes before the field.
  const unlinked = !old && (connecting || answer?.status.state !== "ready");

  return (
    <PickList
      label="Repositories"
      hint={ready ? "Search, or paste a link" : unlinked ? "Or paste a link" : "Paste a link"}
      query={query}
      onQuery={(text) => {
        onLook();
        typeInGithub(text);
      }}
      view={query}
      choices={choices}
      onPick={(url) => void (link ? add(url) : onToggle({ url }))}
      above={
        unlinked && <ConnectGit envId={envId} state={answer?.status.state ?? null} failure={failure} reading={reading} onAgain={() => void readGithub(true)} land={landGithub} />
      }
      head={ready && !connecting && !query && answer?.status.login && <GitAccount envId={envId} login={answer.status.login} />}
    >
      {!link && (unlinked ? <OtherGits envId={envId} /> : <GithubNote {...{ envId, answer, old, searching }} unfound={found?.query === query.trim() ? found.failure : null} query={query.trim()} none={choices.length === 0} />)}
    </PickList>
  );
}

type GithubNoteProps = Pick<Github, "answer" | "old"> & { envId: string; query: string; searching: boolean; unfound: string | null; none: boolean };

/** What the list can't say with its rows: why it is empty, what it waits for, and whose repositories are missing. */
function GithubNote({ envId, answer, old, query, searching, unfound, none }: GithubNoteProps) {
  if (old) return <Note>Update Crew on {machineName(envId)} to see your repositories</Note>;
  if (!answer) return null;
  if (searching) return <Wait>Searching GitHub</Wait>;
  if (unfound) return <Note>GitHub’s search didn’t answer. {unfound}</Note>;
  if (none) return <Note>{query ? `Nothing called “${query}”. You can also paste a link.` : "You don’t have any repositories on GitHub yet."}</Note>;
  if (query || answer.failed.length === 0) return null;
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
      <span className="flex items-center gap-2 text-t3">
        <Spinner />
        {children}
      </span>
    </Note>
  );
}
