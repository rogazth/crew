import { GitMark } from "./GitMark";

/** A repository, wherever it is: the two gits most know, and a link of any other. */
export function RepoArt() {
  return (
    <span className="flex items-center gap-3.5">
      <GitMark of="GitHub" size={30} />
      <GitMark of="GitLab" size={30} />
      <GitMark of="other" size={30} />
    </span>
  );
}
