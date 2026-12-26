import { FileCover } from "../../kit/FileCover";
import { FileTile } from "../../kit/FileTile";
import { useNear } from "../../kit/useNear";
import { kindOf } from "../../lib/library";
import { isSample } from "../../lib/librarySamples";
import { useCover } from "../../state/cover";
import { openFile } from "../../state/fileTabs";
import { goInside, subviewOf, useSubviews } from "../../state/subviews";
import { viewPicture } from "../../state/viewer";
import { isPictureEntry, narrowLibrary, useLibraryViews, useWorkspaceLibrary, viewOf, type Entry } from "../../state/workspaceLibrary";
import { From } from "./From";

type FileCardProps = { workspaceId: string; fileKey: string };

export function FileCard(props: FileCardProps) {
  const file = useWorkspaceLibrary((state) => state[props.workspaceId]?.entries[props.fileKey]);
  return file ? <Card workspaceId={props.workspaceId} file={file} /> : null;
}

const shownOf = ({ key, name, path, sentAt, envId }: Entry) => ({ id: `library ${key}`, name, file: name, source: { env: envId, path, at: sentAt } });

/** The pictures on the page, in its order, for the viewer to go through. */
function picturesOf(workspaceId: string) {
  const { shelves, entries } = useWorkspaceLibrary.getState()[workspaceId]!;
  return shelves.flatMap(({ keys }) => keys.map((key) => entries[key]!)).filter(isPictureEntry).map(shownOf);
}

function Card({ workspaceId, file }: { workspaceId: string; file: Entry }) {
  const [near, ref] = useNear();
  const { key, name, missing, envId } = file;
  const tab = useLibraryViews((state) => viewOf(state, workspaceId).at);
  const first = useWorkspaceLibrary((state) => state[workspaceId]?.shelves[0]?.keys[0] === key);
  const held = useWorkspaceLibrary((state) => tab !== null && state[workspaceId]?.entries[tab] !== undefined);
  const from = useSubviews((state) => subviewOf(state, workspaceId, "library").from === key);
  const cover = useCover(envId, file, near, missing);
  const viewed = isPictureEntry(file);
  // What is written has a tab of its own, in the middle. The page here is for what has none.
  const written = !missing && !isSample(file) && !["picture", "other"].includes(kindOf(name));
  const open = (pressed: HTMLElement) => {
    if (viewed) viewPicture({ picture: shownOf(file), from: pressed, beside: picturesOf(workspaceId) });
    else if (written) openFile(workspaceId, { envId, path: file.path, side: "middle" });
    else goInside(workspaceId, "library", key);
  };
  return (
    // Far from the screen it is not laid out, which clips at its edges: the room inside is for its shadow and its ring.
    <div role="listitem" data-key={key} ref={ref} className="flex min-w-0 flex-col gap-2 p-1 [contain-intrinsic-size:auto_180px] [content-visibility:auto]">
      <FileTile
        name={name}
        gone={missing}
        picture={viewed ? shownOf(file).id : undefined}
        tab={held ? tab === key : first}
        from={from}
        // Only what is near is drawn: with thousands of them, the rest is their boxes.
        cover={(near || isSample(file)) && <FileCover name={name} {...cover} />}
        line={<From workspaceId={workspaceId} file={file} />}
        onFocus={() => narrowLibrary(workspaceId, { at: key })}
        onOpen={open}
      />
    </div>
  );
}
