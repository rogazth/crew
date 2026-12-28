import { useGits } from "../../../state/gitAccounts";
import { useGitConnects } from "../../../state/gitConnect";
import { githubView, useGithub } from "./github";

/** What there is to pick repositories from on a machine, as its page and what is around it have it. */
export function useRepositories(envId: string) {
  const github = useGithub();
  const { accounts, joining, ways } = useGits();
  const { answer, failure, old } = github;
  const linked = accounts.length > 0;
  const view = githubView(github, linked);
  const connecting = useGitConnects((state) => state[envId] !== undefined) || joining !== null;
  return {
    ...view,
    github,
    accounts,
    ways,
    linked,
    connecting,
    /** Whether there is an account is not known yet. */
    waits: !answer && !failure && !old && !connecting && !linked,
    /** With none to list from, connecting one comes before the field. */
    unlinked: !linked && !view.ready && (!old || ways !== null),
  };
}
