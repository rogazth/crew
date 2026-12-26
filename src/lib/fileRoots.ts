import { foldersTo, isWithin, within } from "./filePlace";
import { fileOf } from "./paths";

/** Where Crew keeps its own things in a workspace's folder: its files are not listed among the person's. */
const OWN = /^\.crew(?:\/|$)/;

/** The folder, of those that are listed, that a file is in: the nearest one. Null when it is somewhere else. */
export function rootOf(path: string, roots: readonly string[]): string | null {
  const over = roots.filter((root) => isWithin(root, path) && !OWN.test(within(root, path)));
  return over.sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * A file's path as the workspace's folder has it: what a repository of the person's is linked from there goes by two names, and a file has one tab.
 * `repos`: each by its name in that folder, and where it is.
 */
export function asListed(path: string, folder: string, repos: readonly { name: string; path: string }[]): string {
  const repo = folder && !isWithin(folder, path) ? repos.find((one) => one.path && isWithin(one.path, path)) : undefined;
  return repo ? `${folder}/${repo.name}/${within(repo.path, path)}` : path;
}

export type Step = { name: string; path: string };

/** The folders on the way to a file: from the one that is listed, or from the machine's home or the start of its disk. */
export function stepsTo(path: string, root: string | null, home: string | null): Step[] {
  const from = (folder: string): Step[] => foldersTo(folder, path).map((one) => ({ name: fileOf(one), path: one }));
  if (root) return from(root);
  return home && isWithin(home, path) ? [{ name: "~", path: home }, ...from(home)] : [{ name: "/", path: "/" }, ...from("/")];
}
