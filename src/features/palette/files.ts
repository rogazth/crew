import { fileIcon } from "../../kit/fileIcon";
import { namedFiles } from "../../lib/fileFind";
import { fileKey, type FilePlace } from "../../lib/filePlace";
import { folderOf } from "../../lib/paths";
import type { ProjectFile } from "../../lib/protocol";
import { openFile } from "../../state/fileTabs";
import type { Shelf } from "../../state/paletteFiles";
import type { SentFile } from "../../state/paletteSaid";
import { openSearch } from "../../state/search";
import { activeTab, sidesOf, useTabs, type TabSide } from "../../state/tabs";
import { useWorkspaces } from "../../state/workspaces";
import type { Item } from "./item";
import type { Found } from "./rank";

/** Few enough for the messages under them to be seen. */
const FOUND = 5;

const fileItem = (envId: string, { name, path, relative }: ProjectFile, marks: readonly number[]): Found => ({
  key: `file:${fileKey({ envId, path })}`,
  lead: { icon: fileIcon(name) },
  name,
  fact: folderOf(relative) || undefined,
  does: { go: (side) => goToFile({ envId, path }, side) },
  marks,
});

/** Beside the chat in front, or in the middle when there is none. */
function goToFile(place: FilePlace, side?: TabSide) {
  const { activeId } = useWorkspaces.getState();
  if (!activeId) return;
  const { middle } = sidesOf(useTabs.getState(), activeId);
  openFile(activeId, { ...place, side: side ?? (activeTab(middle).kind === "session" ? "right" : "middle") });
}

/** The files with that name: the workspace's, known already, and then the library's. */
export function filesFound(query: string, shelf: Shelf | null, sent: readonly SentFile[]): Found[] {
  if (!query) return [];
  const here = shelf ? namedFiles(query, shelf.files, FOUND).map(({ file, marks }) => fileItem(shelf.root.envId, file, marks)) : [];
  const there = new Set(here.map(({ key }) => key));
  return [...here, ...sent.map(({ envId, ...file }) => fileItem(envId, file, [])).filter(({ key }) => !there.has(key))];
}

/** The way to all there is for those words, always the last row. `none`: nothing has that name nor was it said, and files may still say it. */
export function everythingFor(query: string, none: boolean): Item | null {
  const { activeId } = useWorkspaces.getState();
  if (!activeId) return null;
  return { key: "everything", lead: { icon: "search" }, name: none ? `Look inside files for “${query}”` : `See everything for “${query}”`, does: { go: (side) => openSearch(activeId, { side, words: query }) } };
}
