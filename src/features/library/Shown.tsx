import { ContextMenu } from "@base-ui/react/context-menu";
import { useEffect, useState } from "react";
import { Button } from "../../kit/Button";
import { Empty } from "../../kit/Empty";
import { FileShapes, FileShelf } from "../../kit/FileTile";
import { FileTools } from "../../kit/FileTools";
import { Icon } from "../../kit/Icon";
import { MenuPopup } from "../../kit/Menu";
import { PartLabel } from "../../kit/PartLabel";
import { Thing } from "../../kit/Thing";
import { useNear } from "../../kit/useNear";
import { namesOf } from "../../lib/carry";
import { moveFiles } from "../../state/libraryFiling";
import { lookAtLibrary, useLibraryLook } from "../../state/libraryLook";
import { pickedIn, unpick } from "../../state/picked";
import { useEscape } from "../../state/subviews";
import { useTabs, type TabSide } from "../../state/tabs";
import { narrowLibrary, olderFiles, partsOf, useLibraryViews, useWorkspaceLibrary, viewOf, type Entry, type Scope } from "../../state/workspaceLibrary";
import { Add } from "./Add";
import { filesWith, pressKeys, whileShown } from "./choosing";
import { FileCard } from "./FileCard";
import { FileItems } from "./FileMenu";
import { MoveFiles } from "./MoveTo";
import { hasMenu, useDots, useTakes, useUploads } from "./offers";
import { Upload } from "./Upload";

/** The files of a page, under their name, with what finds one. After the folders, they stand apart from them. */
export function FilesPart({ scope, side }: { scope: Scope; side: TabSide }) {
  const loading = useWorkspaceLibrary((state) => (state[scope]?.standing ?? "loading") === "loading");
  const view = useLibraryLook((state) => state.view);
  return (
    <section aria-label="Files" className="flex flex-1 flex-col gap-3 not-first:mt-5">
      <PartLabel name="Files" />
      <Tools scope={scope} />
      <div className="mt-1 flex flex-1 flex-col">{loading ? <FileShapes view={view} /> : <Shown scope={scope} side={side} />}</div>
    </section>
  );
}

/** What finds one among them. */
function Tools({ scope }: { scope: Scope }) {
  const query = useLibraryViews((state) => viewOf(state, scope).query);
  const sort = useLibraryViews((state) => viewOf(state, scope).sort);
  const sorts = useWorkspaceLibrary((state) => (state[scope]?.standing === "list" ? state[scope].sorts : undefined));
  const orders = useWorkspaceLibrary((state) => state[scope]?.orders ?? true);
  const { view, order } = useLibraryLook();
  return (
    <FileTools
      sorts={sorts}
      sort={sort}
      onSort={(next) => narrowLibrary(scope, { sort: next })}
      order={order}
      onOrder={orders ? (next) => lookAtLibrary({ order: next }) : null}
      view={view}
      onView={(next) => lookAtLibrary({ view: next })}
      query={query}
      onQuery={(next) => narrowLibrary(scope, { query: next })}
    />
  );
}

/** Once it is gone from the page. */
const AFTER_MENU_MS = 200;

/** The files, as they are narrowed and put in order, after those on their way. */
function Shown({ scope, side }: { scope: Scope; side: TabSide }) {
  const { workspaceId, own } = partsOf(scope);
  const keys = useWorkspaceLibrary((state) => state[scope]?.keys);
  const more = useWorkspaceLibrary((state) => state[scope]?.more ?? false);
  const dots = useDots(scope);
  const uploads = useUploads(scope);
  const narrowed = useLibraryViews((state) => viewOf(state, scope).query.trim() !== "" || viewOf(state, scope).sort !== "all");
  const takes = useTakes(scope);
  const view = useLibraryLook((state) => state.view);
  // Those the menu was asked for.
  const [asked, setAsked] = useState<readonly Entry[]>([]);
  const [moving, setMoving] = useState(false);
  useEffect(() => whileShown(scope), [scope]);
  // Wherever the keys are: a menu that closes may have left them nowhere.
  useEscape(() => useTabs.getState().side === side && pickedIn(scope, keys ?? []).length > 0, () => unpick(scope));
  /** Those a menu at it would be of, if there is one. */
  const menuAt = (target: EventTarget): readonly Entry[] | null => {
    const key = (target as Element).closest<HTMLElement>("[data-key]")?.dataset.key;
    const files = key ? filesWith(scope, key) : [];
    return files.length > 0 && hasMenu(scope, files) ? files : null;
  };
  if (!keys) return null;
  if (keys.length + uploads.length === 0) {
    if (narrowed)
      return (
        <Empty lead={<Icon name="search" />} title="No files found">
          <Button onClick={() => narrowLibrary(scope, { query: "", sort: "all" })}>Show all</Button>
        </Empty>
      );
    if (own !== null) return null;
    return (
      <Empty of="part" lead={<Thing name="library" size={30} />} title="No files here">
        {takes && <Add scope={scope} look="raised" />}
      </Empty>
    );
  }
  return (
    <>
      <ContextMenu.Root
        onOpenChange={(open) => {
          // The keys come back to the file it was of, unless what was picked took them.
          if (!open) setTimeout(() => document.activeElement === document.body && document.querySelector<HTMLElement>(`[data-key="${CSS.escape(asked[0]?.key ?? "")}"] [data-cover]`)?.focus({ preventScroll: true }), AFTER_MENU_MS);
        }}
      >
        <ContextMenu.Trigger
          render={<div />}
          onKeyDown={(event) => pressKeys(event, scope)}
          onContextMenu={(event) => {
            const files = menuAt(event.target);
            if (files) setAsked(files);
            else event.preventBaseUIHandler();
          }}
          // A long press has a wait of its own, which opens what was asked for before.
          onTouchStart={(event) => {
            if (!menuAt(event.target)) event.preventBaseUIHandler();
          }}
        >
          <FileShelf view={view} label="Files">
            {uploads.map((id) => (
              <Upload key={id} id={id} view={view} />
            ))}
            {keys.map((key) => (
              <FileCard key={key} scope={scope} fileKey={key} dots={dots} />
            ))}
          </FileShelf>
          {more && <Older key={keys.length} scope={scope} />}
        </ContextMenu.Trigger>
        <MenuPopup label={namesOf(asked.map(({ name }) => ({ name })))}>
          <FileItems workspaceId={workspaceId} scope={scope} side={side} files={asked} onMove={() => setMoving(true)} />
        </MenuPopup>
      </ContextMenu.Root>
      <MoveFiles open={moving} workspaceId={workspaceId} files={asked} onPick={(folder) => void moveFiles(workspaceId, asked, folder)} onClose={() => setMoving(false)} />
    </>
  );
}

/** Asks for the next page as its end comes near. */
function Older({ scope }: { scope: Scope }) {
  const [near, ref] = useNear();
  useEffect(() => {
    if (near) olderFiles(scope);
  }, [near, scope]);
  return <span ref={ref} className="block h-px" />;
}
