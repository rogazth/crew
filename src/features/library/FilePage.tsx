import { Menu } from "@base-ui/react/menu";
import { useEffect, useState } from "react";
import { Button } from "../../kit/Button";
import { CopyButton } from "../../kit/CopyButton";
import { Empty } from "../../kit/Empty";
import { FileBody } from "../../kit/FileBody";
import { FileSheet } from "../../kit/FileSheet";
import { Icon } from "../../kit/Icon";
import { IconButton } from "../../kit/IconButton";
import { MenuPopup } from "../../kit/Menu";
import { OpenOut } from "../../kit/OpenOut";
import { Page, PageHead, type BackTo } from "../../kit/Page";
import { viewOf } from "../../lib/fileViews";
import { carryHost } from "../../lib/host";
import { kindOf } from "../../lib/library";
import { goesSoon } from "../../lib/libraryFolders";
import { readFile } from "../../lib/readFile";
import { saveBytes } from "../../lib/saveBytes";
import { momentOf } from "../../lib/time";
import { download } from "../../state/carry";
import { useOpenOut, useWhole } from "../../state/fileRead";
import { keepFiles, moveFiles } from "../../state/libraryFiling";
import { goOut, openAll, openFolder, useSource } from "../../state/libraryPlace";
import { placeLeft, useWayBack } from "../../state/subviews";
import type { TabSide } from "../../state/tabs";
import { partsOf, scopeOf, useWorkspaceLibrary, watchWorkspaceLibrary, type Entry, type Scope } from "../../state/workspaceLibrary";
import { FileItems } from "./FileMenu";
import { thingOf } from "./choosing";
import { createdBy, useMaker } from "./maker";
import { MoveFiles } from "./MoveTo";
import { hasMenu } from "./offers";
import { wayInto } from "./way";

/** The file of the page. Moved from here, it is read where it went, so it stays on screen while the way to it changes. */
function useStaying(scope: Scope, fileKey: string) {
  const [moved, setMoved] = useState<{ folder: string | null } | null>(null);
  const to = moved ? scopeOf(partsOf(scope).workspaceId, moved.folder === null ? null : `/${moved.folder}`) : scope;
  useEffect(() => (to === scope ? undefined : watchWorkspaceLibrary(to)), [to, scope]);
  const here = useWorkspaceLibrary((state) => state[scope]?.entries[fileKey]);
  const there = useWorkspaceLibrary((state) => state[to]?.entries[fileKey]);
  const loading = useWorkspaceLibrary((state) => (state[scope]?.standing ?? "loading") === "loading");
  const found: Entry | undefined = here ?? there;
  const [last, setLast] = useState(found);
  if (found && found !== last) setLast(found);
  // Between where it was and where it goes neither has it.
  return { file: found ?? (moved || loading ? last : undefined), loading, stay: (folder: string | null) => setMoved({ folder }) };
}

/** One file of the library, to read. */
export function FilePage({ scope, side, fileKey }: { scope: Scope; side: TabSide; fileKey: string }) {
  const { workspaceId, folder, own } = partsOf(scope);
  const { file, loading, stay } = useStaying(scope, fileKey);
  const from = file && (file.given ? "you" : file.from);
  const source = useSource(workspaceId, from ?? "")?.name;
  const inside = useSource(workspaceId, folder ?? "")?.name;
  const [moving, setMoving] = useState(false);
  const back = () => goOut(workspaceId);
  useWayBack(side, back);
  const env = file?.envId ?? "";
  // One that is gone is not asked for.
  const read = useWhole(env, file?.missing ? undefined : file);
  const open = useOpenOut(env, file?.path ?? "");

  // Where it is: in a folder of the person's, or else in the one that fills itself with who it is from.
  const filed = file?.folder !== undefined && (folder === null || own !== null) ? file.folder : own;
  const filler = folder ?? (source === undefined ? null : from!);
  const library = { name: "Library", go: () => (folder === null ? back() : openAll(workspaceId)) };
  const way: BackTo =
    filed !== null
      ? wayInto(workspaceId, filed, own ?? "", back)
      : filler === null
        ? library
        : { name: filler === "you" ? "From you" : ((folder === null ? source : inside) ?? "Files"), go: folder === null ? () => openFolder(workspaceId, filler) : back, over: [library] };
  const maker = useMaker(scope, file);
  const soon = goesSoon(file?.expiresAt);
  // One sentence: only its first word starts it.
  const fact =
    file &&
    [maker && createdBy(maker), maker ? momentOf(file.sentAt).replace(/^(?:Today|Yesterday)/, (day) => day.toLowerCase()) : momentOf(file.sentAt), soon ? soon.replace("Deleted", "deleted") : file.kept && file.folder === undefined && "kept forever"]
      .filter(Boolean)
      .join(", ");

  const menu = file && hasMenu(scope, [file]);
  return (
    <Page label={file?.name ?? "File"} of={placeLeft(workspaceId, "library", fileKey)} lands>
      <PageHead title={file?.name ?? "File"} picture={file && <FileSheet name={file.name} words={read.words} small />} back={way} fact={fact}>
        {file && (
          <>
            {soon && menu && (
              <Button small icon="keep" onClick={() => void keepFiles(workspaceId, [file], true)}>
                Keep forever
              </Button>
            )}
            {/* One that can't be shown has it under its line. */}
            {!file.missing && open && (kindOf(file.name) !== "other" || viewOf(file.name)) && <OpenOut open={open} small />}
            {menu ? (
              <Menu.Root modal={false}>
                <Menu.Trigger render={<IconButton icon="more" label="More" />} />
                <MenuPopup align="end">
                  <FileItems workspaceId={workspaceId} scope={scope} side={side} files={[file]} onMove={() => setMoving(true)} onTakenOut={() => stay(null)} onDeleted={back} />
                </MenuPopup>
              </Menu.Root>
            ) : (
              // With the path alone there is no menu.
              <CopyButton text={file.path} label="Copy path" />
            )}
          </>
        )}
      </PageHead>
      {file && (
        <MoveFiles
          open={moving}
          workspaceId={workspaceId}
          files={[file]}
          onPick={(to) => {
            stay(to || null);
            void moveFiles(workspaceId, [file], to);
          }}
          onClose={() => setMoving(false)}
        />
      )}
      {!file ? (
        !loading && (
          <Empty of="page" lead={<Icon name="file" />} title="This file is no longer kept">
            <Button onClick={back}>See all files</Button>
          </Empty>
        )
      ) : file.missing ? (
        <Empty of="page" lead={<FileSheet name={file.name} words={null} />} title="This file is no longer there">
          <Button onClick={back}>See all files</Button>
        </Empty>
      ) : (
        <FileBody name={file.name} {...read} open={open} save={() => void (carryHost() ? download([thingOf(file)]) : readFile(file.path, env).then((bytes) => saveBytes(bytes, file.name)))} />
      )}
    </Page>
  );
}
