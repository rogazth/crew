import { Button } from "../../kit/Button";
import { FolderArt } from "../../kit/FolderArt";
import { ListPage } from "../../kit/ListPage";
import { Thing } from "../../kit/Thing";
import { useAway } from "../../state/away";
import { wakeMachines } from "../../state/machines";
import { useSessions } from "../../state/sessions";
import { folderId, goOut, useSource } from "../../state/libraryPlace";
import { placeLeft, useSubviews, subviewOf, useWayBack } from "../../state/subviews";
import { openSession, type TabSide } from "../../state/tabs";
import { reloadLibrary, scopeOf, useWorkspaceLibrary } from "../../state/workspaceLibrary";
import { FilesPart } from "./Shown";

/** The files of a bot, or of a chat. */
export function FolderPage({ workspaceId, side, folder }: { workspaceId: string; side: TabSide; folder: string }) {
  const scope = scopeOf(workspaceId, folder);
  const standing = useWorkspaceLibrary((state) => state[scope]?.standing ?? "loading");
  const off = useAway(useWorkspaceLibrary((state) => state[scope]?.off) ?? []);
  const source = useSource(workspaceId, folder);
  const back = () => goOut(workspaceId);
  useWayBack(side, back);
  // One that is gone has files, and no chat to go to.
  const chat = useSessions((state) => state.rows[folder]?.name);
  const from = useSubviews((state) => subviewOf(state, workspaceId, "library").from !== null);
  return (
    <ListPage
      title={folder === "you" ? "From you" : (source?.name ?? (chat || "Files"))}
      of={placeLeft(workspaceId, "library", folderId(folder))}
      inside={{ name: "Library", go: back }}
      holds="files"
      picture={<FolderArt size={30} />}
      add={
        <>
          {chat !== undefined && (
            <Button small icon="message" onClick={() => openSession(workspaceId, folder)}>
              Go to chat
            </Button>
          )}
          {chat === undefined && standing === "empty" && <Button onClick={back}>See all files</Button>}
        </>
      }
      standing={standing}
      lead={<Thing name="files" size={30} />}
      none="There are no files here now"
      off={off}
      back={from}
      onRetry={() => reloadLibrary(scope)}
      onWake={() => wakeMachines(workspaceId)}
      waiting
    >
      <FilesPart scope={scope} side={side} />
    </ListPage>
  );
}
