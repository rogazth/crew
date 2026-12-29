import { useEffect, useRef, type KeyboardEvent } from "react";
import { create } from "zustand";
import { MatchField } from "../../kit/MatchField";
import { ListedPage, PageHead } from "../../kit/Page";
import { onScreen } from "../../kit/onScreen";
import { useMedia } from "../../kit/useMedia";
import { fileKey, isWithin } from "../../lib/filePlace";
import { LOOSE, type Matching } from "../../lib/matching";
import { matches, PHONE } from "../../lib/media";
import { onDiskNews } from "../../state/diskNews";
import { fileRootOf, mainFolder, pickRoot, rootWith, useFileRoot, type FileRoot } from "../../state/fileRoots";
import { doneAsking, useFileTabs } from "../../state/fileTabs";
import { readShown, showInTree } from "../../state/folders";
import type { TabSide } from "../../state/tabs";
import { Finds } from "./Finds";
import { NewFolder, Tree } from "./Tree";
import { Where } from "./Where";
import "./files.css";

/** What is looked for in each workspace: what was found is still there after opening one of them. */
const useQueries = create<Record<string, string>>()(() => ({}));
const useMatchings = create<Record<string, Matching>>()(() => ({}));

/** The files of a workspace: a field that finds one, by its name or by what it says, and under it the folders. */
export default function Files({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const phone = useMedia(PHONE);
  const root = useFileRoot(workspaceId);
  const query = useQueries((state) => state[workspaceId] ?? "");
  const setQuery = (query: string) => useQueries.setState({ [workspaceId]: query });
  const matching = useMatchings((state) => state[workspaceId] ?? LOOSE);
  const field = useRef<HTMLInputElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const { envId, path } = root;
  const looking = query.trim() !== "";

  useEffect(
    () =>
      onScreen(page.current!, () => {
        const read = () => void readShown({ envId, path });
        read();
        return onDiskNews(envId, read);
      }),
    [envId, path],
  );

  // Asked for from somewhere else: the keys go to the field, or a folder comes in sight.
  const ask = useFileTabs((state) => state.asks[workspaceId]);
  useEffect(() => {
    if (!ask) return;
    doneAsking(workspaceId);
    if (!ask.folder) {
      // On a phone the keyboard comes for a tap on the field alone.
      if (!matches(PHONE)) field.current?.select();
      return;
    }
    useQueries.setState({ [workspaceId]: "" });
    void showInTree(rootFor(workspaceId, ask.folder), ask.folder.path, true);
    // The tree takes the place of what was found first.
    requestAnimationFrame(() => page.current?.querySelector<HTMLElement>("[role=tree]")?.focus({ preventScroll: true }));
  }, [ask, workspaceId]);
  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && query) setQuery("");
    else if (event.key === "ArrowDown" && !looking) page.current!.querySelector<HTMLElement>("[role=tree]")?.focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <ListedPage
      ref={page}
      top={
        // It has no title but on a phone, where nothing else says it: whose files these are is at its right, or over the field.
        <div data-files className="flex flex-col gap-1.5">
          {phone ? (
            <PageHead title="Files">
              <Where workspaceId={workspaceId} root={root} />
            </PageHead>
          ) : (
            <Where workspaceId={workspaceId} root={root} />
          )}
          <div className="flex items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <MatchField
                ref={field}
                matching={matching}
                onMatching={(to) => useMatchings.setState({ [workspaceId]: to })}
                aria-label="Find a file, or what one says"
                placeholder="Find in files"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={press}
                {...(looking && {
                  role: "combobox",
                  "aria-expanded": true,
                  "aria-controls": `finds-${side}`,
                  "aria-autocomplete": "list" as const,
                })}
              />
            </div>
            {!looking && <NewFolder key={fileKey(root)} workspaceId={workspaceId} root={root} />}
          </div>
        </div>
      }
    >
      {looking ? (
        <Finds key={fileKey(root)} id={`finds-${side}`} workspaceId={workspaceId} side={side} root={root} query={query.trim()} matching={matching} field={() => field.current} />
      ) : (
        <Tree key={fileKey(root)} workspaceId={workspaceId} side={side} root={root} />
      )}
    </ListedPage>
  );
}

/** The root that has a folder: the one that shows, or else the one it is in shows. */
function rootFor(workspaceId: string, folder: FileRoot): FileRoot {
  const now = fileRootOf(workspaceId);
  if (now.envId === folder.envId && (now.path === folder.path || isWithin(now.path, folder.path)) && rootWith(workspaceId, folder.envId, `${folder.path}/x`) === now.path) return now;
  const root = {
    envId: folder.envId,
    path: rootWith(workspaceId, folder.envId, `${folder.path}/x`) ?? mainFolder(workspaceId, folder.envId),
  };
  pickRoot(workspaceId, root);
  return root;
}
