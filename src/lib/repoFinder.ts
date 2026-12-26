import { fuzzyMatch } from "./fuzzy";
import type { GithubOwnerFailed, GithubRepo } from "./protocol";

/** At most this many of the person's repositories are drawn for a search. */
export const SHOWN = 50;

/** Whether `text` is an address to copy from rather than words to search for. */
export function isAddress(text: string): boolean {
  const value = text.trim();
  if (!value || /\s/.test(value)) return false;
  return /^([a-z][a-z0-9+.-]*:\/\/|[^@/\s]+@[^:/\s]+:)/i.test(value) || /\.git\/?$/i.test(value) || GITHUB_PAGE.test(value);
}

/** A page of a repository on GitHub, as the browser's address has it: with or without `https://`, on any of its tabs. */
const GITHUB_PAGE = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)(?:[/?#]\S*)?$/i;

/** The address to copy from: a page of GitHub's is its repository's. */
export function addressIn(text: string): string {
  const value = text.trim();
  const [, owner, name] = GITHUB_PAGE.exec(value) ?? [];
  return owner && name ? `https://github.com/${owner}/${name}` : value;
}

/**
 * The person's repositories that match `query`, the best first: by their name, then those whose line says it; all of
 * them, most recently pushed first, for none.
 */
export function matching(repos: GithubRepo[], query: string): GithubRepo[] {
  const needle = query.trim();
  if (!needle) return repos.slice(0, SHOWN);
  const words = needle.toLowerCase().split(/\s+/);
  const score = (repo: GithubRepo): number | null => {
    const named = fuzzyMatch(needle, repo.fullName);
    if (named) return named.score;
    const line = repo.description?.toLowerCase() ?? "";
    return line && words.every((word) => line.includes(word)) ? -1 : null;
  };
  return repos
    .map((repo, at) => ({ repo, at, score: score(repo) }))
    .filter((one): one is { repo: GithubRepo; at: number; score: number } => one.score !== null)
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .slice(0, SHOWN)
    .map((one) => one.repo);
}

/**
 * Whether to ask GitHub too: for an `owner/name`, which may be anyone's, when few of the person's own match, or
 * always when an owner's list came `truncated` (crewd then searches that owner by name). Not for an address, nor for
 * a word or two letters long.
 */
export function asksGithub(query: string, found: number, truncated = false): boolean {
  const needle = query.trim();
  if (needle.length < 3 || isAddress(needle)) return false;
  return truncated || needle.includes("/") || found < 5;
}

/** GitHub's answer without the repositories already drawn above it. */
export function besides(results: GithubRepo[], shown: GithubRepo[]): GithubRepo[] {
  const seen = new Set(shown.map((repo) => repo.fullName.toLowerCase()));
  return results.filter((repo) => !seen.has(repo.fullName.toLowerCase()));
}

/** What a list that couldn't be read says, short enough for a line: an organization, or the list of them; `error`, whole, goes in its tooltip. */
export function failedLine({ owner, error }: GithubOwnerFailed): string {
  const what = owner ? `Couldn’t list ${owner}` : "Couldn’t list your organizations";
  if (/SAML|SSO|single sign-on/i.test(error)) return `${what}: it needs SSO approval`;
  if (/took too long|timed? ?out|Timeout/i.test(error)) return `${what}: GitHub took too long to answer`;
  if (/403|forbidden|permission|not accessible|access/i.test(error)) return `${what}: you don’t have access`;
  if (/resolve host|connect|network|offline/i.test(error)) return `${what}: GitHub couldn’t be reached`;
  return what;
}
