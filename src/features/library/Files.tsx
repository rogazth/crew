import { ListPage } from "../../kit/ListPage";
import { Thing } from "../../kit/Thing";
import { machineName, wakeMachines } from "../../state/machines";
import { placeLeft, useSubviews, wasInside } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { reloadLibrary, useWorkspaceLibrary } from "../../state/workspaceLibrary";
import { Add } from "./Add";
import { Folders } from "./Folders";
import { useIsNaming } from "./naming";
import { useTakes, useUploads } from "./offers";
import { FilesPart } from "./Shown";

/** All the files: who they are from, a folder each, and then the files. */
export function Files({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const standing = useWorkspaceLibrary((state) => state[workspaceId]?.standing ?? "loading");
  const off = useWorkspaceLibrary((state) => state[workspaceId]?.off.map(machineName).join("\n") ?? "");
  const back = useSubviews((state) => wasInside(state, workspaceId, "library"));
  const takes = useTakes(workspaceId);
  const coming = useUploads(workspaceId).length > 0;
  const naming = useIsNaming(workspaceId, "new");
  const loading = standing === "loading";
  return (
    <ListPage
      title="Library"
      of={placeLeft(workspaceId, "library")}
      add={takes && <Add scope={workspaceId} />}
      standing={standing === "empty" && (coming || naming) ? "list" : standing}
      lead={<Thing name="library" size={30} />}
      none={takes ? "Your files, and those your agents make, are kept here" : "What your agents make is kept here"}
      off={off ? off.split("\n") : []}
      back={back}
      onRetry={() => reloadLibrary(workspaceId)}
      onWake={() => wakeMachines(workspaceId)}
      waiting
    >
      <Folders scope={workspaceId} loading={loading} />
      <FilesPart scope={workspaceId} side={side} />
    </ListPage>
  );
}
