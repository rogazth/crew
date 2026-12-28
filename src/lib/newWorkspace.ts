import type { RepoInspected, RepoSource } from "./protocol";

/** A folder or repository picked for a workspace that is not made yet: what was given, and what crewd said it is. */
export type Draft = { source: RepoSource; found: RepoInspected };

/** The list with `draft` at its end, or why not: the same repository, whatever its address's spelling, or the same folder twice. */
export function addDraft(list: Draft[], draft: Draft): { list: Draft[] } | { problem: string } {
  const twin = list.find((other) => sameRepo(other, draft));
  if (twin) return { problem: `Already added as “${titleOf(twin)}”` };
  return { list: [...list, draft] };
}

function sameRepo(a: Draft, b: Draft): boolean {
  if (a.found.key && a.found.key === b.found.key) return true;
  return a.source.path !== undefined && b.source.path !== undefined && bare(a.source.path) === bare(b.source.path);
}

/** Whether it is the one `source` names, however either is spelled. */
export function isFrom({ source, found }: Draft, { url, path }: RepoSource): boolean {
  if (path !== undefined) return source.path !== undefined && bare(source.path) === bare(path);
  return [found.key, source.url].some((one) => one && url && keyOf(one) === keyOf(url));
}

/** Whether it is on one machine's disk, and not at an address any of them can reach. */
export const isOnDisk = ({ source }: Draft): boolean => source.url === undefined || /^(file:|[/~])/i.test(source.url);

/** The gits whose mark is known: only what comes from one wears it. */
export type Git = "GitHub" | "GitLab" | "Bitbucket";
const GITS: Record<string, Git> = { "github.com": "GitHub", "gitlab.com": "GitLab", "bitbucket.org": "Bitbucket" };

/** Whose an address is; null for any other host. */
export const gitOf = (url: string): Git | null => GITS[keyOf(url).split("/")[0]!] ?? null;

/** What it is drawn by: its git's own mark, or a link for any other host. Null is a folder of a disk, which a `file:` address is too. */
export type Mark = Git | "other";
export const markOf = (address: string): Mark | null => gitOf(address) ?? (!address || /^(file:|[/~])/i.test(address) ? null : "other");

/** What it is called: by its name alone, a folder or a repository. */
export function titleOf(draft: Draft): string {
  const { source, found } = draft;
  return source.url && !isOnDisk(draft) ? addressOf(source.url).split("/").at(-1)! : found.name;
}

/** Where it is, to tell it from another of the same name: the folder it is in, or its whole address. */
export function placeOf({ source }: Draft, home: string | null): string {
  if (source.url) return addressOf(source.url);
  return tidyPath(bare(source.path ?? "").replace(/\/[^/]*$/, "") || "/", home);
}

/** A path with `~` for the home it is in. */
export function tidyPath(path: string, home: string | null): string {
  return home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path;
}

const bare = (path: string) => path.replace(/(?<=.)\/+$/, "");

/** An address without what nobody reads: `https://`, `git@`, a trailing `.git`. */
export function addressOf(url: string): string {
  return url
    .trim()
    .replace(/^[a-z+]+:\/\/(?:[^@/]*@)?/i, "")
    .replace(/^[^@/]+@([^:/]+):/, "$1/")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
}

/** The same key for every spelling of an address, as far as telling "already here" goes. */
export function keyOf(url: string): string {
  return addressOf(url).toLowerCase();
}
