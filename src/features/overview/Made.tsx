import { FileCover } from "../../kit/FileCover";
import { cameAt, kindOf, nameParts } from "../../lib/library";
import { useCover } from "../../state/cover";
import { openFile } from "../../state/fileTabs";
import { openHere } from "../../state/libraryPlace";
import { useMadeFiles } from "../../state/madeFiles";
import { openPlace } from "../../state/tabs";
import { viewPicture } from "../../state/viewer";
import { scopeOf, type Entry } from "../../state/workspaceLibrary";

const shownOf = ({ key, name, path, sentAt, envId }: Entry) => ({ id: `made ${key}`, name, file: name, source: { env: envId, path, at: sentAt } });
const isPicture = ({ name }: Entry) => kindOf(name) === "picture";

/** The last files, small, in one line: as many as its card has room for. */
export function Made({ ids, workspaceId, now, most }: { ids: readonly string[]; workspaceId: string; now: number; most: number }) {
  return (
    <div role="list" aria-label="Files for you" className="over-files">
      {ids.slice(0, most).map((id) => (
        <Tile key={id} id={id} workspaceId={workspaceId} now={now} />
      ))}
    </div>
  );
}

function Tile({ id, workspaceId, now }: { id: string; workspaceId: string; now: number }) {
  const file = useMadeFiles((state) => state[workspaceId]?.find(({ key }) => key === id));
  return file ? <File file={file} workspaceId={workspaceId} now={now} /> : null;
}

function File({ file, workspaceId, now }: { file: Entry; workspaceId: string; now: number }) {
  const { envId, name, path, sentAt, key } = file;
  const cover = useCover(envId, file, true);
  const open = (from: HTMLElement) => {
    if (isPicture(file)) viewPicture({ picture: shownOf(file), from, beside: (useMadeFiles.getState()[workspaceId] ?? []).filter(isPicture).map(shownOf) });
    else if (kindOf(name) !== "other") openFile(workspaceId, { envId, path, side: "middle" });
    else {
      // In a folder of the person's it is that folder's page that has it.
      openHere(scopeOf(workspaceId, file.folder === undefined ? null : `/${file.folder}`), key);
      openPlace(workspaceId, "library");
    }
  };
  return (
    <div role="listitem" className="min-w-0">
      <button
        type="button"
        data-stop
        aria-label={`Open ${name}`}
        className="group/file block w-full rounded-r2 text-left focus-visible:shadow-none!"
        title={name}
        onClick={({ currentTarget }) => open(currentTarget)}
      >
        <span className="block h-21 rounded-[10px] bg-frame p-0.5 shadow-[inset_0_0_0_0.5px_var(--line)] transition-shadow duration-160 group-hover/file:shadow-[inset_0_0_0_0.5px_var(--edge)] group-focus-visible/file:shadow-[var(--focusring)]!">
          <span data-picture={shownOf(file).id} className="relative block size-full overflow-hidden rounded-r2 bg-card shadow-lift">
            <FileCover name={name} {...cover} />
          </span>
        </span>
        <span className="mt-1.5 flex flex-col">
          {/* Its type is on its sheet, or it is seen: the room is for its name. */}
          <span data-stem className="truncate text-small font-medium text-t1">
            {nameParts(name)[0]}
          </span>
          <span className="truncate text-mini text-t3">{cameAt(sentAt, now)}</span>
        </span>
      </button>
    </div>
  );
}
