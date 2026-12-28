import { FileCover } from "../../kit/FileCover";
import { FileTile } from "../../kit/FileTile";
import { MenuDots } from "../../kit/MenuDots";
import { useNear } from "../../kit/useNear";
import { cameAt, kindOf } from "../../lib/library";
import { folderKey, goesSoon } from "../../lib/libraryFolders";
import { useCover } from "../../state/cover";
import { openFile } from "../../state/fileTabs";
import { useLibraryLook } from "../../state/libraryLook";
import { openHere, useCameFrom } from "../../state/libraryPlace";
import { isPicked, pressToPick, usePicked } from "../../state/picked";
import { viewPicture } from "../../state/viewer";
import { isPictureEntry, narrowLibrary, partsOf, useLibraryViews, useWorkspaceLibrary, viewOf, type Entry, type Scope } from "../../state/workspaceLibrary";
import { canCarry } from "./choosing";
import { InFolder } from "./InFolder";
import { KeepIt } from "./KeepIt";
import { createdBy, useMaker } from "./maker";
import { hasMenu } from "./offers";

export function FileCard({ scope, fileKey, dots }: { scope: Scope; fileKey: string; /** What is done to it is offered on it. */ dots: boolean }) {
  const file = useWorkspaceLibrary((state) => state[scope]?.entries[fileKey]);
  return file ? <Card scope={scope} file={file} dots={dots} /> : null;
}

const shownOf = ({ key, name, path, sentAt, envId }: Entry) => ({ id: `library ${key}`, name, file: name, source: { env: envId, path, at: sentAt } });

/** The pictures on the page, in its order, for the viewer to go through. */
function picturesOf(scope: Scope) {
  const { keys, entries } = useWorkspaceLibrary.getState()[scope]!;
  return keys.map((key) => entries[key]!).filter(isPictureEntry).map(shownOf);
}

function Card({ scope, file, dots }: { scope: Scope; file: Entry; dots: boolean }) {
  const [near, ref] = useNear();
  const { key, name, size, sentAt, missing, envId } = file;
  const { workspaceId, own } = partsOf(scope);
  const view = useLibraryLook((state) => state.view);
  const tab = useLibraryViews((state) => viewOf(state, scope).at);
  const first = useWorkspaceLibrary((state) => state[scope]?.keys[0] === key);
  const held = useWorkspaceLibrary((state) => tab !== null && state[scope]?.entries[tab] !== undefined);
  const maker = useMaker(scope, file);
  // One that was found is maybe somewhere else than the page is of.
  const elsewhere = file.folder !== undefined && (own === null || folderKey(file.folder) !== folderKey(own)) ? file.folder : null;
  const soon = goesSoon(file.expiresAt);
  const list = view === "list";
  // Of one that is about to go, a tile says that alone, beside what keeps it.
  const by = maker !== null && !(soon && !list) && createdBy(maker, !list);
  const back = useCameFrom(workspaceId, key);
  const cover = useCover(envId, file, near, missing);
  const viewed = isPictureEntry(file);
  const picked = usePicked((state) => isPicked(state, scope, key));
  // What is written has a tab of its own, in the middle. The page here is for what has none.
  const written = !missing && !["picture", "other"].includes(kindOf(name));
  const open = (pressed: HTMLElement) => {
    if (viewed) viewPicture({ picture: shownOf(file), from: pressed, beside: picturesOf(scope) });
    else if (written) openFile(workspaceId, { envId, path: file.path, side: "middle" });
    else openHere(scope, key);
  };
  return (
    // Far from the screen it is not laid out, which clips at its edges: the room inside is for its shadow and its ring. The height
    // it has until then is what it will have, to the pixel and without that room: or what was left far down is come back to somewhere else.
    <div
      role="listitem"
      data-key={key}
      data-carry={canCarry(file) ? scope : undefined}
      data-picked={picked || undefined}
      ref={ref}
      onClickCapture={(event) => pressToPick(event, scope, useWorkspaceLibrary.getState()[scope]!.keys, key)}
      className={`${dots ? "group/card" : ""} relative min-w-0 p-1 [content-visibility:auto] ${list ? "[contain-intrinsic-size:auto_48px]" : "[contain-intrinsic-size:auto_158px] @min-[640px]:[contain-intrinsic-size:auto_198px]"}`}
    >
      <FileTile
        view={view}
        name={name}
        size={size}
        when={soon ?? cameAt(sentAt)}
        from={
          (by || elsewhere) && (
            <>
              {by && (
                <span title={by} className="truncate">
                  {by}
                </span>
              )}
              {elsewhere && <InFolder path={elsewhere} />}
            </>
          )
        }
        // In a folder all are, so it says nothing of them.
        kept={file.kept === true && file.folder === undefined}
        soon={soon !== null && dots}
        gone={missing}
        picked={picked}
        picture={viewed ? shownOf(file).id : undefined}
        tab={held ? tab === key : first}
        back={back}
        // Only what is near is drawn: with thousands of them, the rest is their boxes.
        cover={near && <FileCover name={name} small={list} {...cover} />}
        onFocus={() => narrowLibrary(scope, { at: key })}
        onOpen={open}
      />
      {dots && soon && <KeepIt workspaceId={workspaceId} file={file} list={list} />}
      {dots && hasMenu(scope, [file]) && <MenuDots of={name} className={list ? "top-1/2 right-3 -translate-y-1/2" : "top-3 right-3"} />}
    </div>
  );
}
