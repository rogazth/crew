import { dropZone } from "../../kit/drop";
import { cantGoInto, type Carried } from "../../lib/carry";
import { fileOf, folderOf } from "../../lib/paths";
import { useCarry } from "../../state/carry";
import { addToFolder, movePaths, moves } from "../../state/diskFiling";
import type { FileRoot } from "../../state/fileRoots";
import { openFolder } from "../../state/folders";
import { sayFailed } from "../../state/undo";
import { inCarried, inDropped, type Inside } from "../../state/wholeFolders";

type Row = HTMLElement | null;
const rowAt = (at: Element): Row => at.closest<HTMLElement>("[role=treeitem]");

/** Lets files be let go in a tree: on a folder, on what is in one, or past the last row. From the same machine they move, and else they are copied. */
export function takesInTree(tree: HTMLElement, root: FileRoot, base: string): () => void {
  /** The folder it would go in, and its row when it is in sight. */
  const folderUnder = (at: Element) => {
    const row = rowAt(at);
    if (!row) return { folder: base, row: null };
    const folder = row.ariaExpanded === null ? folderOf(row.dataset.path!) : row.dataset.path!;
    return { folder, row: tree.querySelector<HTMLElement>(`[data-path="${CSS.escape(folder)}"]`) };
  };
  const areHere = (things: readonly Carried[]) => things.every(({ envId }) => envId === root.envId);
  const add = async (folder: string, files: readonly (File | Carried)[], folders: readonly { name: string; read: () => Promise<Inside<File | Carried>[]> }[]) => {
    const inside: { from: File | Carried; into: string }[] = files.map((from) => ({ from, into: "" }));
    for (const { name, read } of folders)
      try {
        inside.push(...(await read()).map(({ file, folder }) => ({ from: file, into: folder })));
      } catch (failure) {
        sayFailed(`Could not add ${name}`, failure);
      }
    await addToFolder(root, folder, inside);
  };
  return dropZone(tree, {
    takes: (load, at) => {
      if (!moves(root.envId)) return null;
      const { folder, row } = folderUnder(at);
      if (load.is === "own") {
        const things = useCarry.getState().things;
        if (areHere(things) && cantGoInto(things, { envId: root.envId, path: folder })) return null;
      }
      return { as: "into", spot: row ?? tree, says: `${load.is === "own" && areHere(useCarry.getState().things) ? "Move" : "Copy"} to ${fileOf(folder)}` };
    },
    spring: (at) => {
      const row = rowAt(at);
      return row?.ariaExpanded === "false" ? { on: row, open: () => openFolder(root, row.dataset.path!, true) } : null;
    },
    drop: (_, at, brought) => {
      const { folder } = folderUnder(at);
      if (brought) return void add(folder, brought.files, (brought.trees ?? []).map((entry) => ({ name: entry.name, read: () => inDropped(entry) })));
      const things = useCarry.getState().things;
      if (areHere(things)) return void movePaths(root, things, folder);
      void add(folder, things.filter((thing) => !thing.folder), things.filter((thing) => thing.folder).map((thing) => ({ name: thing.name, read: () => inCarried(thing) })));
    },
    scrolls: () => ({ box: tree, axis: "y" }),
  });
}
