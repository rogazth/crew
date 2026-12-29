import { Menu } from "@base-ui/react/menu";
import { useState } from "react";
import { Button } from "../../kit/Button";
import { FolderArt } from "../../kit/FolderArt";
import { FolderNaming } from "../../kit/FolderNaming";
import { Empty } from "../../kit/Empty";
import { IconButton } from "../../kit/IconButton";
import { ListPage } from "../../kit/ListPage";
import { MenuPopup } from "../../kit/Menu";
import { Thing } from "../../kit/Thing";
import { folderAt, foldersIn, holderOf, nameOf, wrongName } from "../../lib/libraryFolders";
import { useAway } from "../../state/away";
import { renameFolder } from "../../state/libraryFiling";
import { folderId, goOut, openAll } from "../../state/libraryPlace";
import { wakeMachines } from "../../state/machines";
import { placeLeft, useSubviews, subviewOf, useWayBack } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { partsOf, reloadLibrary, useLibraryViews, useWorkspaceLibrary, viewOf, type Scope } from "../../state/workspaceLibrary";
import { Add } from "./Add";
import { FolderAsks, FolderItems, type FolderAsk } from "./FolderMenu";
import { Folders } from "./Folders";
import { doneNaming, nameHere, useIsNaming } from "./naming";
import { useAllOff, useTakes, useUploads } from "./offers";
import { FilesPart } from "./Shown";
import { wayInto } from "./way";

/** A folder of the person's: the folders and the files in it. */
export function OwnFolderPage({ scope, side }: { scope: Scope; side: TabSide }) {
  const { workspaceId, own } = partsOf(scope);
  const path = own!;
  const name = nameOf(path);
  const standing = useWorkspaceLibrary((state) => state[scope]?.standing ?? "loading");
  const off = useAway(useWorkspaceLibrary((state) => state[scope]?.off) ?? []);
  const folders = useWorkspaceLibrary((state) => state[scope]?.folders) ?? [];
  // Also while what is looked for finds none.
  const narrowed = useLibraryViews((state) => viewOf(state, scope).query !== "" || viewOf(state, scope).sort !== "all");
  const listed = useWorkspaceLibrary((state) => (state[scope]?.keys.length ?? 0) > 0) || narrowed;
  const from = useSubviews((state) => subviewOf(state, workspaceId, "library").from !== null);
  const takes = useTakes(scope);
  const coming = useUploads(scope).length > 0;
  const naming = useIsNaming(scope, "new");
  const renaming = useIsNaming(scope, "title");
  const [asks, setAsks] = useState<FolderAsk | null>(null);
  const back = () => goOut(workspaceId);
  useWayBack(side, back);
  const loading = standing === "loading";
  const folder = folderAt(folders, path);
  const inside = foldersIn(folders, path);
  const allOff = useAllOff(scope, folder?.on);
  // While it is read the Library's page knows whether there is anything to wait for.
  const held = useWorkspaceLibrary((state) => folderAt(state[workspaceId]?.folders ?? [], path)?.files);
  const files = loading ? held !== 0 : listed;
  const gone = !loading && !folder && (standing === "empty" || standing === "list");
  const holder = holderOf(path);
  const add = gone ? (
    <Button onClick={() => openAll(workspaceId)}>See all files</Button>
  ) : (
    takes &&
    folder && (
      <>
        <Menu.Root modal={false}>
          <Menu.Trigger render={<IconButton icon="more" label="More" />} />
          <MenuPopup align="end">
            <FolderItems workspaceId={workspaceId} folder={folder} off={allOff} onRename={() => nameHere(scope, "title")} onAsk={(what) => setAsks({ what, folder })} />
          </MenuPopup>
        </Menu.Root>
        <Add scope={scope} />
      </>
    )
  );
  return (
    <>
      <ListPage
        title={name}
        of={placeLeft(workspaceId, "library", folderId(`/${path}`))}
        inside={wayInto(workspaceId, holder, holder, back)}
        holds="files"
        naming={renaming && folder && <FolderNaming look="title" label="Name of the folder" name={name} wrong={(next) => wrongName(folders, holder, next, path)} onSave={(next) => renameFolder(workspaceId, folder, next)} onLeave={doneNaming} />}
        picture={<FolderArt size={30} />}
        add={add}
        // Empty, its head has the same: what is done to it, and what fills it.
        standing={gone ? "empty" : standing === "empty" ? "list" : standing}
        lead={<Thing name="files" size={30} />}
        none="This folder is no longer there"
        off={off}
        back={from}
        onRetry={() => reloadLibrary(scope)}
        onWake={() => wakeMachines(workspaceId)}
        waiting
      >
        <Folders scope={scope} />
        {standing === "empty" && !coming && !naming && inside.length === 0 && (
          <Empty lead={<Thing name="files" size={30} />} title="This folder is empty">
            {takes && !gone && <Add scope={scope} look="raised" />}
          </Empty>
        )}
        {(files || coming) && <FilesPart scope={scope} side={side} />}
      </ListPage>
      <FolderAsks workspaceId={workspaceId} asks={asks} onClose={() => setAsks(null)} />
    </>
  );
}
