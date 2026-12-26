/** A file or a folder, and the machine it is on: two machines can hold the same path. */
export type FilePlace = { envId: string; path: string };

export const fileKey = ({ envId, path }: FilePlace): string => `${envId}:${path}`;

/** Where a path is in a folder; the whole of it when it is somewhere else. */
export function within(root: string, path: string): string {
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

export const isWithin = (root: string, path: string): boolean => path !== root && within(root, path) !== path;

/** The folders from `root` down to what holds `path`, the outermost first; none when it is not in it. */
export function foldersTo(root: string, path: string): string[] {
  if (!isWithin(root, path)) return [];
  const names = within(root, path).split("/").slice(0, -1);
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return names.map((_, at) => prefix + names.slice(0, at + 1).join("/"));
}
