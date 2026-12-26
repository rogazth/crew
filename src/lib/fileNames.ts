import { fileOf, folderOf } from "./paths";

/** What each file is called beside the others: its name, and its folder too when two go by the same one. Nothing for what is no file. */
export function fileNames(paths: readonly string[]): string[] {
  const seen = new Map<string, Set<string>>();
  for (const path of paths) if (path) seen.set(fileOf(path), (seen.get(fileOf(path)) ?? new Set()).add(path));
  return paths.map((path) => {
    const name = path && fileOf(path);
    const folder = name && seen.get(name)!.size > 1 ? fileOf(folderOf(path)) : "";
    return folder ? `${folder}/${name}` : name;
  });
}
