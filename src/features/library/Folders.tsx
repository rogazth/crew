import { ContextMenu } from "@base-ui/react/context-menu";
import { useState } from "react";
import { arrowGrid } from "../../kit/arrowGrid";
import { Filters } from "../../kit/Filters";
import { FolderCard, FolderCardNaming, FolderShapes, FolderShelf, RestOfFolders } from "../../kit/FolderCard";
import { MenuItem, MenuLine, MenuPopup } from "../../kit/Menu";
import { MenuDots } from "../../kit/MenuDots";
import { PartLabel } from "../../kit/PartLabel";
import "../../kit/sides.css";
import { folderKey, foldersIn, nameOf, pathIn, wrongName, type Folder } from "../../lib/libraryFolders";
import type { LibrarySource } from "../../lib/libraryContract";
import { makeFolder, renameFolder } from "../../state/libraryFiling";
import { folderId, openFolder, useCameFrom } from "../../state/libraryPlace";
import { useComing } from "../../state/libraryUploads";
import { useSessions } from "../../state/sessions";
import { narrowLibrary, partsOf, useLibraryViews, useWorkspaceLibrary, viewOf, type FolderKind, type Scope } from "../../state/workspaceLibrary";
import { FolderAsks, FolderItems, SourceItems, type FolderAsk } from "./FolderMenu";
import { doneNaming, nameHere, useIsNaming, useNamedKey } from "./naming";
import { hasSourceMenu, useAllOff } from "./offers";
import { useChooseFiles } from "./useChooseFiles";

const KINDS: { id: FolderKind; label: string }[] = [
  { id: "all", label: "All" },
  { id: "own", label: "Yours" },
  { id: "chats", label: "By chat" },
];

/** The folders of a library: the person's, and then those that fill themselves, one for each who files are from. A folder of the person's has its
 *  own the same way, all of them and none that fill themselves, so nothing moves from one page to the other. */
export function Folders({ scope, loading = false }: { scope: Scope; loading?: boolean }) {
  const { workspaceId, own: inside } = partsOf(scope);
  const sources = useWorkspaceLibrary((state) => (inside === null ? state[scope]?.sources : undefined)) ?? [];
  // While a folder's page is read, what is in it is known from the Library's.
  const folders = useWorkspaceLibrary((state) => (inside !== null && state[scope]?.standing === "loading" ? state[workspaceId] : state[scope])?.folders) ?? [];
  const view = useLibraryViews((state) => viewOf(state, scope));
  const naming = useIsNaming(scope, "new");
  const own = foldersIn(folders, inside ?? "");
  const both = own.length > 0 && sources.length > 0;
  const kind = both ? view.kind : "all";
  const all = inside !== null || view.all;
  const shown = { own: kind === "chats" ? [] : own, chats: kind === "own" ? [] : sources };
  const count = shown.own.length + shown.chats.length + Number(naming);
  // With what narrows them there are some, though none are shown.
  if (!loading && count === 0) return null;
  return (
    <section aria-label="Folders" className="flex flex-col gap-3">
      <PartLabel
        name="Folders"
        beside={
          inside !== null ? undefined : both && (
            // Where they do not fit, they scroll. The room around them is for the ring of the keys.
            <div className="sides -my-1 p-1" data-by-scroll>
              <div className="w-max">
                <Filters label="Whose" options={KINDS} value={kind} onChange={(next) => narrowLibrary(scope, { kind: next })} />
              </div>
            </div>
          )
        }
      >
        {inside === null && <RestOfFolders count={count} all={all} onAll={(next) => narrowLibrary(scope, { all: next })} />}
      </PartLabel>
      {loading ? (
        <FolderShapes />
      ) : (
        <Shelf scope={scope} folders={shown.own} sources={shown.chats} all={all} kind={kind} />
      )}
    </section>
  );
}

/** The one a menu was asked for: a folder of the person's by its key, or one that fills itself by its id. */
type On = { own: string } | { source: string } | null;

/** The folders, with a new one at the start while its name is typed, and what is done to each. */
function Shelf({ scope, folders, sources, all, kind }: { scope: Scope; folders: readonly Folder[]; sources: readonly LibrarySource[]; all: boolean; kind: FolderKind }) {
  const { workspaceId, own } = partsOf(scope);
  const naming = useIsNaming(scope, "new");
  const named = useNamedKey(scope);
  const known = useWorkspaceLibrary((state) => state[scope]?.folders) ?? [];
  const [on, setOn] = useState<On>(null);
  const [asks, setAsks] = useState<FolderAsk | null>(null);
  const asked = on && "own" in on ? known.find(({ key }) => key === on.own) : undefined;
  const source = on && "source" in on ? sources.find(({ id }) => id === on.source) : undefined;
  const allOff = useAllOff(scope, asked?.on);
  const [choose, field] = useChooseFiles(workspaceId, "Chosen for From you");
  const holder = own ?? "";
  if (folders.length === 0 && !naming && sources.length === 0) return null;
  /** The folder under it, if that one has a menu. */
  const menuAt = (target: EventTarget): On => {
    const card = (target as Element).closest<HTMLElement>("[data-own], [data-source]")?.dataset;
    if (card?.own !== undefined) return { own: card.own };
    return card?.source !== undefined && hasSourceMenu(card.source, useSessions.getState().rows) ? { source: card.source } : null;
  };
  return (
    <>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          render={<div />}
          onKeyDown={arrowGrid}
          onContextMenu={(event) => {
            const at = menuAt(event.target);
            if (at) setOn(at);
            else event.preventBaseUIHandler();
          }}
          // A long press has a wait of its own, which opens what was asked for before.
          onTouchStart={(event) => {
            if (!menuAt(event.target)) event.preventBaseUIHandler();
          }}
        >
          <FolderShelf label="Folders" all={all}>
            {naming && (
              <div role="listitem" className="min-w-0">
                <FolderCardNaming label="Name of the new folder" wrong={(name) => wrongName(known, holder, name)} onSave={async (name) => {
                    const why = await makeFolder(workspaceId, pathIn(holder, name));
                    // By its name it may be past the ones that show, and it is none of the chats'.
                    if (!why) narrowLibrary(scope, { all: true, ...(kind === "chats" && { kind: "all" }) });
                    return why;
                  }} onLeave={doneNaming} />
              </div>
            )}
            {folders.map((folder) =>
              folder.key === named ? (
                <div key={folder.key} role="listitem" className="min-w-0">
                  <FolderCardNaming
                    label="Name of the folder"
                    name={nameOf(folder.path)}
                    files={folder.files}
                    wrong={(name) => wrongName(known, holder, name, folder.path)}
                    onSave={(name) => renameFolder(workspaceId, folder, name)}
                    onLeave={doneNaming}
                  />
                </div>
              ) : (
                <OwnFolder key={folder.key} workspaceId={workspaceId} folder={folder} />
              ),
            )}
            {sources.map((one) => (
              <SourceFolder key={one.id} workspaceId={workspaceId} source={one} />
            ))}
          </FolderShelf>
        </ContextMenu.Trigger>
        <MenuPopup label={asked ? nameOf(asked.path) : source?.name}>
          <MenuItem icon="folder" onClick={() => openFolder(workspaceId, asked ? `/${asked.path}` : source!.id)}>
            Open
          </MenuItem>
          {asked && (
            <>
              <MenuLine />
              <FolderItems workspaceId={workspaceId} folder={asked} off={allOff} onRename={() => nameHere(scope, { key: asked.key })} onAsk={(what) => setAsks({ what, folder: asked })} />
            </>
          )}
          {source && <SourceItems workspaceId={workspaceId} source={source} off={allOff} onAdd={choose} />}
        </MenuPopup>
      </ContextMenu.Root>
      {field}
      <FolderAsks workspaceId={workspaceId} asks={asks} onClose={() => setAsks(null)} />
    </>
  );
}

function OwnFolder({ workspaceId, folder: { path, key, files } }: { workspaceId: string; folder: Folder }) {
  const back = useCameFrom(workspaceId, folderId(`/${path}`));
  const coming = useComing(({ list }) => list.filter((one) => one.workspaceId === workspaceId && folderKey(one.folder) === key && one.key === null && !one.problem).length);
  const failed = useComing(({ list }) => list.filter((one) => one.workspaceId === workspaceId && folderKey(one.folder) === key && one.problem).length);
  const says = coming > 0 ? { text: `Adding ${coming === 1 ? "1 file" : `${coming} files`}` } : failed > 0 ? { text: failed === 1 ? "1 file could not be added" : `${failed} files could not be added`, bad: true } : null;
  return (
    <div role="listitem" data-own={key} className="group/card relative min-w-0">
      <FolderCard name={nameOf(path)} mark={`/${path}`} files={files} says={says} back={back} onOpen={() => openFolder(workspaceId, `/${path}`)} />
      <MenuDots of={nameOf(path)} className="top-4 right-3" />
    </div>
  );
}

function SourceFolder({ workspaceId, source }: { workspaceId: string; source: LibrarySource }) {
  const { id, name, files } = source;
  const back = useCameFrom(workspaceId, folderId(id));
  const named = id === "you" ? "From you" : name;
  const menu = useSessions((state) => hasSourceMenu(id, state.rows));
  return (
    <div role="listitem" data-source={id} className="group/card relative min-w-0">
      <FolderCard name={named} mark={id} files={files} back={back} onOpen={() => openFolder(workspaceId, id)} />
      {menu && <MenuDots of={named} className="top-4 right-3" />}
    </div>
  );
}
