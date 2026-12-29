import { ContextMenu } from "@base-ui/react/context-menu";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Button } from "../../kit/Button";
import { Empty } from "../../kit/Empty";
import { FileIcon } from "../../kit/FileIcon";
import { FolderNaming } from "../../kit/FolderNaming";
import { Icon } from "../../kit/Icon";
import { IconButton } from "../../kit/IconButton";
import { MenuPopup } from "../../kit/Menu";
import { Thing } from "../../kit/Thing";
import { scrollerOf, showRow, useLineHeight, useRows } from "../../kit/useRows";
import { Waiting } from "../../kit/Waiting";
import { fileKey } from "../../lib/filePlace";
import { folderOf } from "../../lib/paths";
import { carriedBy } from "../../state/carry";
import { isPicked, keyToPick, pressToPick, takeFrom, unpick, usePicked } from "../../state/picked";
import { namesOf, type Carried } from "../../lib/carry";
import { problemText } from "../../lib/fileProblem";
import { rowsOf, treeMove, typedRow, type TreeRow } from "../../lib/fileTree";
import { downIn, foldersIn, goToRow, keepDownIn, openFolder, readShown, useFolders } from "../../state/folders";
import { useWrapsOne, type FileRoot } from "../../state/fileRoots";
import { openFile } from "../../state/fileTabs";
import { openOver } from "../../state/settings";
import { activeTab, stripOf, useTabs, type TabSide } from "../../state/tabs";
import { makeDir, movePaths, placeOfFiles, renamePath, trashPaths, useMoves } from "../../state/diskFiling";
import { undoLast } from "../../state/undo";
import { takesInTree } from "./dropInTree";
import { MoveInTree } from "./MoveInTree";
import { TreeItems } from "./TreeItems";
import { doneNamingRow, nameRow, useTreeNaming } from "./treeNaming";
import "../../kit/lines.css";

/** Letters typed closer than this are one name. */
const TYPING = 700;

/** The file of that machine that is the open tab of a side. */
function useOpenFile(workspaceId: string, envId: string): string | null {
  return useTabs((state) => {
    const open = [state.side, "right", "middle"] as const;
    for (const side of open) {
      const tab = activeTab(stripOf(state, workspaceId, side));
      if (tab.kind === "file" && tab.envId === envId) return tab.path;
    }
    return null;
  });
}

/** The folder whose things are the first level: with a single folder in the workspace, that folder is not a row. */
function useBase(workspaceId: string, root: FileRoot): { base: string; only: string | null } {
  const top = useFolders((state) => foldersIn(state, root).listed[root.path]);
  const wraps = useWrapsOne(workspaceId, root);
  const only = wraps && top?.length === 1 && top[0]!.dir ? top[0]!.path : null;
  return { base: only ?? root.path, only };
}

const listOf = (root: FileRoot) => `tree ${fileKey(root)}`;

/** Makes a folder at the first level, which no row of the tree is for. While the tree is empty, the way to it is there. */
export function NewFolder({ workspaceId, root }: { workspaceId: string; root: FileRoot }) {
  const { base } = useBase(workspaceId, root);
  const any = useFolders((state) => (foldersIn(state, root).listed[base]?.length ?? 0) > 0);
  if (!any) return null;
  return <IconButton icon="folder-new" label="New folder" onClick={() => nameRow({ list: listOf(root), holder: base, path: null })} />;
}

/** The folders of a root, opened one at a time. The keys stay on the tree, and one row is where they are. */
export function Tree({ workspaceId, side, root }: { workspaceId: string; side: TabSide; root: FileRoot }) {
  const id = useId();
  const { listed, opened, at, problem, shown } = useFolders((state) => foldersIn(state, root));
  const { base, only } = useBase(workspaceId, root);
  const shut = only !== null && !opened[only];
  // Opened is what is read again with the rest.
  useEffect(() => {
    if (only && shut) openFolder(root, only, true);
  }, [root, only, shut]);
  const list = listOf(root);
  const naming = useTreeNaming(({ now }) => (now?.list === list ? now : null));
  const rows = withNew(rowsOf(base, listed, opened), naming?.path === null ? naming.holder : null, base);
  const current = useOpenFile(workspaceId, root.envId);
  const on = at === null ? -1 : rows.findIndex(({ entry }) => entry.path === at);
  const high = useLineHeight();
  const { watch, from, to } = useRows(rows.length, high, downIn(root));
  const box = useRef<HTMLDivElement>(null);
  // A folder asked for at the first level is named in the first row, wherever the tree was.
  const atTop = naming?.path === null && naming.holder === base;
  useLayoutEffect(() => {
    if (atTop) scrollerOf(box.current!).scrollTop = 0;
  }, [atTop]);
  const typed = useRef({ text: "", when: 0 });

  // Asked for from outside: only then does the tree move by itself.
  const seen = useRef(shown);
  useLayoutEffect(() => {
    if (seen.current === shown) return;
    seen.current = shown;
    if (on >= 0) showRow(box.current!, on, high);
  }, [shown, on, high]);
  useEffect(() => {
    const view = scrollerOf(box.current!);
    const { envId, path } = root;
    const keep = () => keepDownIn({ envId, path }, view.scrollTop);
    view.addEventListener("scroll", keep, { passive: true });
    return () => view.removeEventListener("scroll", keep);
  }, [root]);

  // What is chosen, and what is carried from here.
  const paths = rows.map(({ entry }) => entry.path);
  const carried = useEffectEvent(({ dataset }: HTMLElement): Carried[] =>
    takeFrom(list, paths, dataset.path!).flatMap((path) => {
      const entry = rows.find((row) => row.entry.path === path)?.entry;
      return entry ? [{ envId: root.envId, path, name: entry.name, size: null, folder: entry.dir }] : [];
    }),
  );
  useEffect(() => {
    const stop = carriedBy(list, (element) => carried(element));
    return () => {
      stop();
      unpick(list);
      doneNamingRow();
    };
  }, [list]);

  // What is done to them.
  const moves = useMoves(root.envId);
  useEffect(() => takesInTree(box.current!, root, base), [root, base]);
  const [asked, setAsked] = useState<{ things: readonly Carried[]; holder: string }>({ things: [], holder: base });
  const [moving, setMoving] = useState(false);
  const thingsAt = (path: string): Carried[] =>
    takeFrom(list, paths, path).flatMap((one) => {
      const entry = rows.find((row) => row.entry.path === one)?.entry;
      return entry ? [{ envId: root.envId, path: one, name: entry.name, size: null, folder: entry.dir }] : [];
    });
  /** Those a menu at it would be of. None where it would have nothing, or one thing alone: what is under the rows has its button over them, and several that can't be moved have nothing. */
  const menuAt = (target: EventTarget): { path: string; things: Carried[] } | null => {
    const path = (target as Element).closest<HTMLElement>("[data-path]")?.dataset.path;
    if (path === undefined || (target as Element).matches("input")) return null;
    const things = thingsAt(path);
    return things.length === 1 || (things.length > 1 && moves) ? { path, things } : null;
  };
  const ask = ({ path, things }: { path: string; things: Carried[] }) => {
    const thing = things[0]!;
    setAsked({ things, holder: thing.folder ? thing.path : folderOf(thing.path) });
    goToRow(root, path);
  };
  const makeIn = (holder: string) => {
    if (holder !== base) openFolder(root, holder, true);
    nameRow({ list, holder, path: null });
  };
  const back = () => requestAnimationFrame(() => box.current?.focus({ preventScroll: true }));

  const go = (index: number) => {
    goToRow(root, rows[index]!.entry.path);
    showRow(box.current!, index, high);
  };
  const open = ({ entry, open }: TreeRow, keep = false) => {
    if (entry.dir) openFolder(root, entry.path, !open);
    else openFile(workspaceId, { envId: root.envId, path: entry.path, side, keep });
  };
  const press = (event: KeyboardEvent) => {
    // Not from the field a name is typed in.
    if (event.target !== event.currentTarget) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && !event.shiftKey && event.key.toLowerCase() === "z") return void (undoLast(placeOfFiles(root)) && event.preventDefault());
    if (at !== null && rows[on] && moves && (event.key === "F2" || event.key === "Delete" || (event.metaKey && event.key === "Backspace"))) {
      event.preventDefault();
      return void (event.key === "F2" ? nameRow({ list, holder: folderOf(at), path: at }) : trashPaths(root, thingsAt(at)));
    }
    if ((event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) && rows[on]) {
      event.preventDefault();
      const row = document.getElementById(`${id}-${on}`);
      const { left, bottom } = (row ?? event.currentTarget).getBoundingClientRect();
      return void row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: left + 32, clientY: bottom }));
    }
    if (event.key.startsWith("Arrow") && event.shiftKey) {
      const move = treeMove(event.key, rows, on, 1);
      const to = move && "go" in move ? move.go : null;
      if (to !== null) go(to);
      return void keyToPick(event, list, paths, { from: at, to: to === null ? null : paths[to]! });
    }
    if (keyToPick(event, list, paths, { from: null, to: null })) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const move = treeMove(event.key, rows, on, Math.floor(scrollerOf(box.current!).clientHeight / high) - 1);
    if (move) unpick(list);
    if (move && "go" in move) go(move.go);
    else if (move) openFolder(root, rows[move.turn]!.entry.path, move.open);
    else if ((event.key === "Enter" || (event.key === " " && !typed.current.text)) && rows[on]) open(rows[on]);
    else if (event.key.length === 1) {
      const now = event.timeStamp;
      const text = (now - typed.current.when < TYPING ? typed.current.text : "") + event.key;
      typed.current = { text, when: now };
      const next = typedRow(text, rows, on);
      if (next >= 0) go(next);
    } else return;
    event.preventDefault();
  };

  const here = listed[base] !== undefined;
  return (
    <>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          render={<div />}
          ref={(element) => {
            box.current = element;
            return watch(element);
          }}
          role="tree"
          aria-label="Files"
          aria-multiselectable
          tabIndex={0}
          aria-activedescendant={on >= from && on < to ? `${id}-${on}` : undefined}
          onKeyDown={press}
          onContextMenu={(event) => {
            const at = menuAt(event.target);
            if (at) ask(at);
            else event.preventBaseUIHandler();
          }}
          // A long press has a wait of its own, which opens what was asked for before.
          onTouchStart={(event) => {
            if (!menuAt(event.target)) event.preventBaseUIHandler();
          }}
          className="lines"
        >
          {rows.length > 0 && (
            <div role="none" className="lines-in" style={{ height: rows.length * high }}>
              {rows.slice(from, to).map((row, index) => naming && row.entry.path === (naming.path ?? NEW) ? (
                <NamingRow key="naming" row={row} top={(from + index) * high}>
                  <FolderNaming
                    look="line"
                    label={naming.path === null ? "Name of the new folder" : `Name of ${row.entry.name}`}
                    name={naming.path === null ? "" : row.entry.name}
                    wrong={(name) => (name.includes("/") ? "No / in a name" : null)}
                    onSave={(name) => (naming.path === null ? makeDir(root, naming.holder, name) : renamePath(root, { envId: root.envId, path: naming.path, name: row.entry.name, folder: row.entry.dir }, name))}
                    onLeave={() => {
                      // The keys come back to the tree, but not from somewhere they were taken to.
                      if (box.current?.contains(document.activeElement)) back();
                      doneNamingRow();
                    }}
                  />
                </NamingRow>
              ) : (
                <Row key={row.entry.path} list={list} onPick={(event) => pressToPick(event, list, paths, row.entry.path) && goToRow(root, row.entry.path)} id={`${id}-${from + index}`} row={row} at={from + index === on} current={row.entry.path === current} within={current !== null && row.entry.path.startsWith(`${folderOf(current)}/`) ? depthOf(folderOf(current), base) : null} top={(from + index) * high} onPress={(twice) => {
                  goToRow(root, row.entry.path);
                  // The second press of a double one keeps the file that the first one opened.
                  if (!twice) open(row);
                  else if (!row.entry.dir) open(row, true);
                }} />
              ))}
            </div>
          )}
          {rows.length === 0 && (
            <div role="none" className="flex h-full flex-col">
              {problem && !here && <Trouble root={root} text={problemText(problem, "folder")} />}
              {!root.path && (
                <Empty lead={<Thing name="files" size={30} />} title="This workspace has no folder here yet">
                  <Button onClick={() => openOver("workspace", { section: "context" })}>Link a folder</Button>
                </Empty>
              )}
              {here && root.path && (
                <Empty lead={<Thing name="files" size={30} />} title="No files yet">
                  <Button icon="folder-new" onClick={() => makeIn(base)}>
                    New folder
                  </Button>
                </Empty>
              )}
              {!here && !problem && root.path && <Waiting />}
            </div>
          )}
        </ContextMenu.Trigger>
        <MenuPopup label={asked.things.length > 0 ? namesOf(asked.things) : "Files"}>
          <TreeItems
            things={asked.things}
            moves={moves}
            onNew={() => requestAnimationFrame(() => makeIn(asked.holder))}
            onRename={() => requestAnimationFrame(() => nameRow({ list, holder: folderOf(asked.things[0]!.path), path: asked.things[0]!.path }))}
            onMove={() => setMoving(true)}
            onDelete={() => void trashPaths(root, asked.things)}
          />
        </MenuPopup>
      </ContextMenu.Root>
      <MoveInTree open={moving} root={root} base={base} things={asked.things} onPick={(folder) => void movePaths(root, asked.things, folder)} onClose={() => setMoving(false)} />
    </>
  );
}

/** What stands for a folder that has no name yet. */
const NEW = "\0new";
/** The rows with a new folder at the start of the one it is made in. */
function withNew(rows: TreeRow[], holder: string | null, base: string): TreeRow[] {
  if (holder === null) return rows;
  const at = holder === base ? -1 : rows.findIndex(({ entry }) => entry.path === holder);
  if (at < 0 && holder !== base) return rows;
  return rows.toSpliced(at + 1, 0, { entry: { name: "", path: NEW, dir: true, ignored: false }, depth: at < 0 ? 0 : rows[at]!.depth + 1, open: false, waiting: false });
}

function NamingRow({ row: { entry, depth }, top, children }: { row: TreeRow; top: number; children: React.ReactNode }) {
  return (
    <div role="none" style={{ transform: `translateY(${top}px)` }} className="line-row z-1 h-auto! min-h-(--row) bg-sheet!">
      <span aria-hidden className="tree-depth" style={{ "--depth": depth, "--in": 0 } as React.CSSProperties} />
      <span className="w-3 flex-none" />
      <FileIcon name={entry.name} folder={entry.dir} className="tree-lead" />
      <span className="ml-0.5 flex min-w-0 flex-1 rounded-r1 bg-card px-1.5 py-0.5 shadow-field">{children}</span>
    </div>
  );
}

/** Which line a folder draws down what it holds: the first one is that of a folder at the top. None for the top itself. */
function depthOf(folder: string, base: string): number | null {
  const deep = folder.slice(base.length).split("/").length - 2;
  return folder.startsWith(`${base}/`) ? deep : null;
}

function Trouble({ root, text }: { root: FileRoot; text: string }) {
  return (
    <Empty lead={<Thing name="files" size={30} />} title={text}>
      <Button onClick={() => void readShown(root)}>
        Try again
      </Button>
    </Empty>
  );
}

type RowProps = { list: string; onPick: (event: MouseEvent) => void; id: string; row: TreeRow; at: boolean; current: boolean; /** Which of its lines is of the folder the open file is in. */ within: number | null; top: number; onPress: (twice: boolean) => void };

function Row({ list, onPick, id, row: { entry, depth, open }, at, current, within, top, onPress }: RowProps) {
  const picked = usePicked((state) => isPicked(state, list, entry.path));
  return (
    <div
      id={id}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={picked || current}
      data-carry={list}
      data-path={entry.path}
      data-picked={picked || undefined}
      aria-expanded={entry.dir ? open : undefined}
      data-at={at || undefined}
      data-ignored={entry.ignored || undefined}
      title={entry.name}
      style={{ transform: `translateY(${top}px)` }}
      onClickCapture={onPick}
      onClick={({ detail }) => onPress(detail > 1)}
      className="line-row"
    >
      <span aria-hidden className="tree-depth" data-in={within ?? undefined} style={{ "--depth": depth, "--in": within ?? 0 } as React.CSSProperties} />
      <span className="grid w-3 flex-none place-items-center text-quiet">{entry.dir && <Icon name="chevron-right" size={12} className="tree-turn" />}</span>
      <FileIcon name={entry.name} folder={entry.dir} className="tree-lead" />
      <span className="ml-0.5 min-w-0 truncate">{entry.name}</span>
    </div>
  );
}
