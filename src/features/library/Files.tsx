import { ContextMenu } from "@base-ui/react/context-menu";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { arrowGrid } from "../../kit/arrowGrid";
import { Button } from "../../kit/Button";
import { SearchField } from "../../kit/Field";
import { Icon } from "../../kit/Icon";
import { ListPage } from "../../kit/ListPage";
import { MenuItem, MenuPopup } from "../../kit/Menu";
import { Note } from "../../kit/Note";
import { PreviewMark } from "../../kit/PreviewMark";
import { Segmented } from "../../kit/Segmented";
import { useNear } from "../../kit/useNear";
import { kindOf, SORTS } from "../../lib/library";
import { isSample } from "../../lib/librarySamples";
import { openFile } from "../../state/fileTabs";
import { machineName } from "../../state/machines";
import { newSession } from "../../state/newSessions";
import { wasInside, useSubviews } from "../../state/subviews";
import { fileTab, moveTab, sideOf, sidesOf, useTabs, type TabSide } from "../../state/tabs";
import { goToFile, narrowLibrary, olderFiles, reloadLibrary, useLibraryViews, useWorkspaceLibrary, viewOf, type Entry } from "../../state/workspaceLibrary";
import { FileCard } from "./FileCard";
import { Sources } from "./Sources";

export const SAMPLE_WHY = "Sample files, not yours. Crew on this workspace’s machine can’t list its files yet.";

/** How far down each workspace's list was left. */
const downs = new Map<string, number>();

/** The files by when they came, the last first. */
export function Files({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const standing = useWorkspaceLibrary((state) => state[workspaceId]?.standing ?? "loading");
  const preview = useWorkspaceLibrary((state) => state[workspaceId]?.preview ?? false);
  const off = useWorkspaceLibrary((state) => state[workspaceId]?.off.map(machineName).join("\n") ?? "");
  const back = useSubviews((state) => wasInside(state, workspaceId, "library"));
  return (
    <ListPage
      title="Library"
      add={
        standing === "list" ? (
          preview && <PreviewMark why={SAMPLE_WHY} />
        ) : (
          <Button look="main" small icon="plus" onClick={() => newSession(workspaceId)}>
            New session
          </Button>
        )
      }
      standing={standing}
      lead={<Icon name="library" size={20} />}
      none="What your agents make is kept here"
      off={off ? off.split("\n") : []}
      back={back}
      onRetry={() => reloadLibrary(workspaceId)}
    >
      <Down workspaceId={workspaceId} />
      <Narrow workspaceId={workspaceId} />
      <Shelves workspaceId={workspaceId} side={side} />
      <Untold workspaceId={workspaceId} />
    </ListPage>
  );
}

/** What finds one among them: by name or who, by kind, by who. */
function Narrow({ workspaceId }: { workspaceId: string }) {
  const query = useLibraryViews((state) => viewOf(state, workspaceId).query);
  const sort = useLibraryViews((state) => viewOf(state, workspaceId).sort);
  const sorts = useWorkspaceLibrary((state) => state[workspaceId]?.sorts);
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      narrowLibrary(workspaceId, { query: "" });
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      event.currentTarget.closest("[role=region]")?.querySelector<HTMLElement>("[data-cover]")?.focus();
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <SearchField aria-label="Search files" placeholder="Search" value={query} onChange={(event) => narrowLibrary(workspaceId, { query: event.target.value })} onKeyDown={keys} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 empty:hidden">
        {sorts && sorts.length > 0 && <Segmented label="Kind" options={sorts.map((id) => ({ id, label: SORTS[id] }))} value={sort} onChange={(next) => narrowLibrary(workspaceId, { sort: next })} />}
        {/* With little room, on a line of its own. */}
        <span className="ml-auto flex min-w-0 empty:hidden @max-[400px]:basis-full">
          <Sources workspaceId={workspaceId} />
        </span>
      </div>
    </div>
  );
}

/** Whether a file has a tab to be read in. */
const opens = (file: Entry) => !file.missing && kindOf(file.name) !== "other";

function openBeside(workspaceId: string, { envId, path }: Entry, side: TabSide) {
  const other = side === "middle" ? "right" : "middle";
  const { key } = fileTab({ envId, path });
  // One that is open on this side goes over as it is: opened first, it would take the library's place.
  if (sideOf(sidesOf(useTabs.getState(), workspaceId), key) === side) moveTab(workspaceId, key, other);
  else openFile(workspaceId, { envId, path, side: other });
}

function Shelves({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const shelves = useWorkspaceLibrary((state) => state[workspaceId]?.shelves);
  const more = useWorkspaceLibrary((state) => state[workspaceId]?.more ?? false);
  // The file the menu was asked for.
  const [on, setOn] = useState<string | null>(null);
  const asked = useWorkspaceLibrary((state) => (on === null ? undefined : state[workspaceId]?.entries[on]));
  if (!shelves) return null;
  if (shelves.length === 0) return <p className="py-8 text-center text-t3">Nothing found</p>;
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={<div />}
        className="flex flex-col gap-5"
        onKeyDown={(event) => arrowGrid(event)}
        onContextMenu={(event) => {
          const key = (event.target as Element).closest<HTMLElement>("[data-key]")?.dataset.key;
          const file = key ? useWorkspaceLibrary.getState()[workspaceId]?.entries[key] : undefined;
          // With the path alone to offer there is no menu: one choice is none.
          if (file && !isSample(file) && (file.sessionId || opens(file))) setOn(file.key);
          else event.preventBaseUIHandler();
        }}
      >
      {shelves.map(({ when, keys }) => (
        <section key={when} aria-label={when} className="flex flex-col gap-2.5">
          <h2 className="text-label text-t3">{when}</h2>
          <div role="list" className="-m-1 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-1 gap-y-2">
            {keys.map((key) => (
              <FileCard key={key} workspaceId={workspaceId} fileKey={key} />
            ))}
          </div>
        </section>
      ))}
      {more && <Older key={shelves.reduce((all, { keys }) => all + keys.length, 0)} workspaceId={workspaceId} />}
      </ContextMenu.Trigger>
      <MenuPopup>
        {asked?.sessionId && (
          <MenuItem icon="message" onClick={() => void goToFile(workspaceId, asked)}>
            Go to chat
          </MenuItem>
        )}
        {asked && opens(asked) && (
          <MenuItem icon="panel" onClick={() => openBeside(workspaceId, asked, side)}>
            Open beside
          </MenuItem>
        )}
        {asked && (
          <MenuItem icon="copy" onClick={() => void navigator.clipboard.writeText(asked.path)}>
            Copy path
          </MenuItem>
        )}
      </MenuPopup>
    </ContextMenu.Root>
  );
}

/** Asks for the next page as its end comes near. */
function Older({ workspaceId }: { workspaceId: string }) {
  const [near, ref] = useNear();
  useEffect(() => {
    if (near) olderFiles(workspaceId);
  }, [near, workspaceId]);
  return <span ref={ref} className="h-px" />;
}

/** A machine that cannot say what it has, beside others that can: what it has is missing. */
function Untold({ workspaceId }: { workspaceId: string }) {
  const names = useWorkspaceLibrary((state) => (state[workspaceId]?.preview ? "" : (state[workspaceId]?.untold.map(machineName).join(", ") ?? "")));
  return names ? <Note>Files on {names} need a newer Crew there</Note> : null;
}

/** Keeps how far down the page is, and is there again when it is come back to. */
function Down({ workspaceId }: { workspaceId: string }) {
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const page = mark.current!.closest<HTMLElement>("[role=region]")!;
    page.scrollTop = downs.get(workspaceId) ?? 0;
    const keep = () => void downs.set(workspaceId, page.scrollTop);
    page.addEventListener("scroll", keep, { passive: true });
    return () => page.removeEventListener("scroll", keep);
  }, [workspaceId]);
  return <span ref={mark} hidden />;
}
