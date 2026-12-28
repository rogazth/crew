import type * as crewd from "./protocol";

/**
 * What the window asks of a library and of the files on a disk that crewd does not do yet: folders, moving, deleting, undoing and adding.
 * While it is developed it is acted out by this same contract (lib/pretend.ts). What crewd does answer is in protocol.ts, which is
 * generated from it, and is only added to here.
 */

/** Where a file is in the library, and how long it stays. */
type Filed = {
  /** The person's folder it is in, `Quotes/2026`; none, it is in no folder. */
  folder?: string;
  /** It is the person's own file, named where it is: what goes is its place in the library, never the file. */
  original?: boolean;
};

export type LibraryFile = crewd.LibraryFile & Filed;
export type WorkspaceFile = crewd.WorkspaceFile & Filed;

/** The last one first, by name, or the largest first. */
export type LibraryOrder = "last" | "name" | "size";

export type LibraryAsk = crewd.LibraryAsk & {
  /** The last one first, when it is not said. */
  order?: LibraryOrder;
  /** Only those right in this folder, or, with a `query`, also in the ones inside it; empty, those in no folder. */
  folder?: string;
  /** The ones the person deleted and can still get back, and not the others. */
  deleted?: boolean;
};

export type LibrarySource = crewd.LibrarySource & {
  /** How many files are from it. */
  files?: number;
  /** When the last of them came, in epoch milliseconds. */
  lastAt?: number;
};

/** A folder of the person's. It has no id: it is its path of names, the same on every machine. */
export type LibraryFolder = {
  /** `Quotes/2026`: no name has a `/`. */
  path: string;
  /** The path in the one spelling it is compared by: two machines' folders with the same key are one. */
  key: string;
  /** How many files are in it and in the folders inside it. */
  files: number;
  /** When the last of them came, in epoch milliseconds. */
  lastAt?: number;
};

export type WorkspaceLibrary = Omit<crewd.WorkspaceLibrary, "files" | "sources"> & {
  files: WorkspaceFile[];
  sources: LibrarySource[];
  /** How many there are of what was asked, over all its pages. A crewd that does not say it knows no `order` either. */
  total?: number;
  /** All the person's folders, each after the one it is in. A crewd that does not say them knows none. */
  folders?: LibraryFolder[];
};

/** What `library_folder_create` and `library_folder_move` answer. */
export type LibraryFolderPlaced = {
  /** Its path as it is now. */
  folder: string;
  /** There is a folder there already: nothing was moved. */
  clash: boolean;
};

/**
 * What a move, a delete or `library_keep` answers, and `library_undo` takes: how it was. `kept`: whether its days did not end it, by itself
 * and not for its folder. crewd does keep files, and puts that back; the folders of it are not there yet.
 */
export type LibraryUndo = crewd.LibraryUndo;

/** What `library_add` answers: an upload that ends as a file of the library. */
export type LibraryAdded = { id: string; path: string };

/** `library-changed`: a file came, went or moved, or a folder did. `folder`: the one that moved, or that was deleted (`to` is null). */
export type LibraryChanged = crewd.LibraryChanged & { folder?: { from: string; to: string | null } };

/** What `path_move`, `path_restore` and `upload_place` answer. */
export type PathPlaced = {
  /** Where it is now, or where it would be, on a `clash`. */
  path: string;
  /** There is something there already: nothing was done. */
  clash: boolean;
};

/** What `path_trash` answers, and `path_restore` takes to bring it back. `system`: it is in the system's own trash. */
export type PathTrashed = { path: string; held: string; system: boolean };
