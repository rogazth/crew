import type { BackTo } from "../../kit/Page";
import { nameOf } from "../../lib/libraryFolders";
import { openAll, openFolder } from "../../state/libraryPlace";

/** The way to what is in the person's folder `path` ("" for the Library itself), from the outermost. The step this page was opened from, `came`, goes back. */
export function wayInto(workspaceId: string, path: string, came: string, back: () => void): BackTo {
  const parts = path ? path.split("/") : [];
  const way = [
    { name: "Library", mark: "/", go: () => (came === "" ? back() : openAll(workspaceId)) },
    ...parts.map((_, at) => {
      const one = parts.slice(0, at + 1).join("/");
      return { name: nameOf(one), mark: `/${one}`, go: () => (one === came ? back() : openFolder(workspaceId, `/${one}`)) };
    }),
  ];
  return { ...way.at(-1)!, over: way.slice(0, -1) };
}
