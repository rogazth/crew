import { dropZone, type Brought, type Take } from "../../kit/drop";
import type { Carried } from "../../lib/carry";
import { folderKey, nameOf, pathIn } from "../../lib/libraryFolders";
import { useCarry } from "../../state/carry";
import { recordOf } from "../../state/libraryFile";
import { makeFolder, moveFiles, type Filed } from "../../state/libraryFiling";
import { folderIn, openFolder } from "../../state/libraryPlace";
import { addToLibrary } from "../../state/libraryUploads";
import { subviewOf, useSubviews } from "../../state/subviews";
import { sayFailed } from "../../state/undo";
import { inCarried, inDropped, type Inside } from "../../state/wholeFolders";
import { narrowLibrary, partsOf, useWorkspaceLibrary, type Entry, type Scope } from "../../state/workspaceLibrary";

/** The folder that is under something: a card, or a step of the way back. Of the person's it is its path after a `/`, and the Library itself is only that. */
const markAt = (at: Element): string | undefined => at.closest<HTMLElement>("[data-folder]")?.dataset.folder;

/** Those of the library that are known here, with the folder each is in. */
const entryOf = (scope: Scope, { envId, library }: Carried): Entry | undefined => (library ? useWorkspaceLibrary.getState()[scope]?.entries[`${envId} ${library}`] : undefined);

/** Whether all of them are in that folder already. */
const areIn = (scope: Scope, things: readonly Carried[], folder: string) => things.every((thing) => entryOf(scope, thing) !== undefined && folderKey(entryOf(scope, thing)!.folder ?? "") === folderKey(folder));

/** Lets files be let go on a page of the Library: on it, on a folder, or on a step of the way back, each of which opens when it is waited on. */
export function takesFiles(element: HTMLElement, scope: Scope): () => void {
  const { workspaceId, folder, own } = partsOf(scope);
  const held = () => useWorkspaceLibrary.getState()[scope];

  const takes = (outside: boolean, at: Element): Take => {
    const { takes = [], sources = [] } = held() ?? {};
    if (takes.length === 0) return null;
    const things = outside ? [] : useCarry.getState().things;
    const mark = markAt(at) ?? (folder === null ? "/" : folder);
    if (!mark.startsWith("/")) {
      const from = sources.find(({ id }) => id === mark);
      const refuses = from && mark !== "you" ? `Files here are the ones ${from.name} made` : "Files here are the ones you gave";
      if (markAt(at) !== undefined) return { refuses };
      return outside ? { as: "all", refuses } : null;
    }
    const to = mark.slice(1);
    if (markAt(at) !== undefined) return !outside && areIn(scope, things, to) ? null : { as: "into" };
    if (folderIn(subviewOf(useSubviews.getState(), workspaceId, "library").id) === null && subviewOf(useSubviews.getState(), workspaceId, "library").id !== null) return null;
    // What is in the library already is not put in it again.
    if (!outside && own === null && things.every(({ library }) => library)) return null;
    return !outside && areIn(scope, things, to) ? null : { as: "all", says: `Drop to ${things.some(({ library }) => library) ? "move" : "add"} to ${to ? nameOf(to) : "Library"}`, ...(!outside && { art: { files: things.map(({ name }) => name) } }) };
  };

  /** Each with its files, as a folder of the same name. */
  const addFolders = (folders: readonly { name: string; read: () => Promise<Inside<File | Carried>[]> }[], to: string) => {
    // By their names they may be past the ones that show.
    if (folders.length > 0) narrowLibrary(scope, { all: true });
    for (const { name, read } of folders)
      read().then(
        (all) => {
          if (all.length === 0) void makeFolder(workspaceId, pathIn(to, name));
          for (const folder of new Set(all.map(({ folder }) => folder))) addToLibrary(workspaceId, pathIn(to, folder), all.filter((one) => one.folder === folder).map(({ file }) => file));
        },
        (failure: unknown) => sayFailed(`Could not add ${name}`, failure),
      );
  };

  const drop = async (at: Element, brought: Brought | null) => {
    const to = (markAt(at) ?? (own === null ? "/" : `/${own}`)).slice(1);
    if (brought) {
      if (brought.files.length > 0) addToLibrary(workspaceId, to, brought.files);
      addFolders((brought.trees ?? []).map((tree) => ({ name: tree.name, read: () => inDropped(tree) })), to);
      return;
    }
    const carried = useCarry.getState().things;
    addFolders(carried.filter(({ folder }) => folder).map((thing) => ({ name: thing.name, read: () => inCarried(thing) })), to);
    const things = carried.filter(({ folder }) => !folder);
    // One that was sent in a chat is in the library, though who carries it did not know.
    const known = await Promise.all(things.map(async (thing): Promise<Filed | null> => (thing.library ? { ...thing, id: thing.library } : recordOf(workspaceId, thing).then((found) => found && { ...found, envId: thing.envId }, () => null))));
    const filed = known.filter((one) => one !== null);
    if (filed.length > 0 && (to || own !== null || things.every(({ library }) => library))) void moveFiles(workspaceId, filed, to || null);
    const rest = things.filter((_, index) => known[index] === null);
    if (rest.length > 0) addToLibrary(workspaceId, to, rest);
  };

  return dropZone(element, {
    takes: (load, at) => takes(load.is === "outside", at),
    spring: (at) => {
      const on = at.closest<HTMLElement>("[data-folder]");
      const mark = on?.dataset.folder;
      if (!on || !mark?.startsWith("/") || mark === "/" || !held()?.takes.length) return null;
      return { on, open: () => openFolder(workspaceId, mark) };
    },
    drop: (_, at, brought) => void drop(at, brought),
    scrolls: () => {
      const box = element.querySelector<HTMLElement>(":scope > [role=region]");
      return box && { box, axis: "y" };
    },
  });
}
