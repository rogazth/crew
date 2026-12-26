import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { Button } from "../../kit/Button";
import { Empty } from "../../kit/Empty";
import { Icon } from "../../kit/Icon";
import { showRow, useRows } from "../../kit/useRows";
import { Waiting } from "../../kit/Waiting";
import { rowsOf, treeMove, typedRow, type TreeRow } from "../../lib/fileTree";
import { downIn, foldersIn, goToRow, keepDownIn, openFolder, readShown, useFolders } from "../../state/folders";
import { useWrapsOne, type FileRoot } from "../../state/fileRoots";
import { openFile } from "../../state/fileTabs";
import { activeTab, stripOf, useTabs, type TabSide } from "../../state/tabs";
import { fileIcon } from "../../kit/fileIcon";
import { problemText } from "./problems";
import "../../kit/lines.css";

const ROW = 28;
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

/** The folders of a root, opened one at a time. The keys stay on the tree, and one row is where they are. */
export function Tree({ workspaceId, side, root }: { workspaceId: string; side: TabSide; root: FileRoot }) {
  const id = useId();
  const { listed, opened, at, problem, shown } = useFolders((state) => foldersIn(state, root));
  // With a single folder in the workspace, that folder is not a row: what it holds is the first level.
  const wraps = useWrapsOne(workspaceId, root);
  const top = listed[root.path];
  const only = wraps && top?.length === 1 && top[0]!.dir ? top[0]!.path : null;
  const base = only ?? root.path;
  const shut = only !== null && !opened[only];
  // Opened is what is read again with the rest.
  useEffect(() => {
    if (only && shut) openFolder(root, only, true);
  }, [root, only, shut]);
  const rows = rowsOf(base, listed, opened);
  const current = useOpenFile(workspaceId, root.envId);
  const on = at === null ? -1 : rows.findIndex(({ entry }) => entry.path === at);
  const { watch, from, to } = useRows(rows.length, ROW, downIn(root));
  const box = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", when: 0 });

  // Asked for from outside: only then does the tree move by itself.
  const seen = useRef(shown);
  useLayoutEffect(() => {
    if (seen.current === shown) return;
    seen.current = shown;
    if (on >= 0) showRow(box.current!, on, ROW);
  }, [shown, on]);
  useEffect(() => {
    const view = box.current!;
    const { envId, path } = root;
    const keep = () => keepDownIn({ envId, path }, view.scrollTop);
    view.addEventListener("scroll", keep, { passive: true });
    return () => view.removeEventListener("scroll", keep);
  }, [root]);

  const go = (index: number) => {
    goToRow(root, rows[index]!.entry.path);
    showRow(box.current!, index, ROW);
  };
  const open = ({ entry, open }: TreeRow, keep = false) => {
    if (entry.dir) openFolder(root, entry.path, !open);
    else openFile(workspaceId, { envId: root.envId, path: entry.path, side, keep });
  };
  const press = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const move = treeMove(event.key, rows, on, Math.floor(box.current!.clientHeight / ROW) - 1);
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
    <div
      ref={(element) => {
        box.current = element;
        return watch(element);
      }}
      role="tree"
      aria-label="Files"
      tabIndex={0}
      aria-activedescendant={on >= from && on < to ? `${id}-${on}` : undefined}
      onKeyDown={press}
      className="lines"
    >
      {rows.length > 0 && (
        <div role="none" className="relative mb-6" style={{ height: rows.length * ROW }}>
          {rows.slice(from, to).map((row, index) => (
            <Row key={row.entry.path} id={`${id}-${from + index}`} row={row} at={from + index === on} current={row.entry.path === current} top={(from + index) * ROW} onPress={(twice) => {
              goToRow(root, row.entry.path);
              // The second press of a double one keeps the file that the first one opened.
              if (!twice) open(row);
              else if (!row.entry.dir) open(row, true);
            }} />
          ))}
        </div>
      )}
      {problem && !here && <Trouble root={root} text={problemText(problem, "folder")} />}
      {!root.path && <Empty lead={<Icon name="folder" size={20} />} title="This workspace has no folder here yet" />}
      {here && rows.length === 0 && <Empty lead={<Icon name="folder" size={20} />} title="No files yet" />}
      {!here && !problem && root.path && <Waiting />}
    </div>
  );
}

function Trouble({ root, text }: { root: FileRoot; text: string }) {
  return (
    <Empty lead={<Icon name="folder" size={20} />} title={text}>
      <Button className="mt-3" onClick={() => void readShown(root)}>
        Try again
      </Button>
    </Empty>
  );
}

type RowProps = { id: string; row: TreeRow; at: boolean; current: boolean; top: number; onPress: (twice: boolean) => void };

function Row({ id, row: { entry, depth, open }, at, current, top, onPress }: RowProps) {
  return (
    <div
      id={id}
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={current}
      aria-expanded={entry.dir ? open : undefined}
      data-at={at || undefined}
      data-ignored={entry.ignored || undefined}
      title={entry.name}
      style={{ transform: `translateY(${top}px)` }}
      onClick={({ detail }) => onPress(detail > 1)}
      className="line-row"
    >
      <span aria-hidden className="tree-depth" style={{ "--depth": depth } as React.CSSProperties} />
      {entry.dir ? <Icon name="chevron-right" size={13} className="tree-turn ml-1.5 text-quiet" /> : <span className="ml-1.5 w-[13px] flex-none" />}
      <Icon name={entry.dir ? "folder" : fileIcon(entry.name)} size={15} className="tree-lead text-quiet" />
      <span className="min-w-0 truncate">{entry.name}</span>
    </div>
  );
}
