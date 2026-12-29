import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../kit/Button";
import { Empty } from "../../kit/Empty";
import { FoundFile, FoundHead, FoundLine, FoundRow } from "../../kit/FoundRows";
import { Icon } from "../../kit/Icon";
import { roomOver, scrollerOf, showAt, topsOf, useLineHeight, useRows } from "../../kit/useRows";
import { findFiles } from "../../lib/fileFind";
import { fileKey } from "../../lib/filePlace";
import { sameMatching, type Matching } from "../../lib/matching";
import { fileOf, folderOf } from "../../lib/paths";
import type { LineMatch } from "../../lib/protocol";
import { carries } from "../../state/carry";
import { findInFiles, readNames, useNames, type Found } from "../../state/fileFinds";
import type { FileRoot } from "../../state/fileRoots";
import { openFile } from "../../state/fileTabs";
import { openSearch } from "../../state/search";
import { filesTab, onTabClosed, sideOf, sidesOf, useTabs, type TabSide } from "../../state/tabs";

/** Enough names to pick from, and few enough for what files say to be in sight under them. */
const NAMES = 8;
/** What one letter is in is everywhere. */
const LEAST = 2;
const SETTLES = 140;
const NONE = [] as const;

type FindRow =
  | { is: "head"; key: string; text: string }
  | { is: "file"; key: string; path: string; folder: string }
  | { is: "line"; key: string; path: string; line: LineMatch }
  | { is: "note"; key: string; text: string };

function rowsFor(names: readonly { path: string; relative: string }[], found: Found | null): FindRow[] {
  const rows: FindRow[] = names.map(({ path, relative }) => ({ is: "file", key: `name ${path}`, path, folder: folderOf(relative) }));
  const files = found?.result?.files ?? [];
  if (files.length > 0 || found?.problem) rows.push({ is: "head", key: "in files", text: "In files" });
  if (found?.problem) rows.push({ is: "note", key: "problem", text: found.problem });
  for (const { path, relative, lines } of files) {
    rows.push({ is: "file", key: `in ${path}`, path, folder: folderOf(relative) });
    for (const line of lines) rows.push({ is: "line", key: `${path}:${line.line}`, path, line });
  }
  if (found?.result?.truncated) rows.push({ is: "note", key: "more", text: "There is more. Write more of it to see less." });
  return rows;
}

const picks = (row: FindRow | undefined) => row?.is === "file" || row?.is === "line";

const looks = ({ is }: FindRow) => ({ head: is === "head", under: is === "line" });

/** What was found, and where one was in it, by workspace and root: the same words come back to it. */
type Left = { workspaceId: string; query: string; matching: Matching; found: Found | null; lit: string | null; down: number };
const lefts = new Map<string, Left>();
onTabClosed((workspaceId, key) => {
  if (key === filesTab().key) for (const [of, left] of lefts) if (left.workspaceId === workspaceId) lefts.delete(of);
});

type FindsProps = { id: string; workspaceId: string; side: TabSide; root: FileRoot; query: string; matching: Matching; field: () => HTMLInputElement | null };

/** What was found: the files with that name, and then the lines that say it. The keys stay in the field, and one row is lit. */
export function Finds({ id, workspaceId, side, root, query, matching, field }: FindsProps) {
  const { envId, path } = root;
  const files = useNames((state) => state[fileKey(root)]) ?? NONE;
  const of = `${workspaceId} ${fileKey(root)}`;
  const [left] = useState(() => {
    const held = lefts.get(of);
    return held?.query === query && sameMatching(held.matching, matching) ? held : null;
  });
  const [found, setFound] = useState(left?.found ?? null);
  const [lit, setLit] = useState(left?.lit ?? null);
  const [asked, setAsked] = useState(query);
  if (asked !== query) {
    setAsked(query);
    setLit(null);
  }
  const box = useRef<HTMLDivElement>(null);
  const keep = useEffectEvent((down: number) => {
    if (sideOf(sidesOf(useTabs.getState(), workspaceId), filesTab().key)) lefts.set(of, { workspaceId, query, matching, found, lit, down });
  });
  useLayoutEffect(() => {
    const view = scrollerOf(box.current!);
    return () => keep(view.scrollTop);
  }, []);

  useEffect(() => void readNames({ envId, path }), [envId, path]);
  useEffect(() => {
    if (query.length < LEAST) return;
    let left = false;
    const soon = setTimeout(() => void findInFiles({ envId, path }, query, matching, `files ${workspaceId} ${side}`).then((now) => now && !left && setFound(now)), SETTLES);
    return () => {
      left = true;
      clearTimeout(soon);
    };
  }, [envId, path, query, matching, workspaceId, side]);

  // What was found for what was typed before stays until the new comes, so nothing blinks.
  const rows = rowsFor(findFiles(query, files, NAMES), query.length < LEAST ? null : found);
  const at = rows.findIndex((row) => (lit === null ? picks(row) : row.key === lit));
  const high = useLineHeight();
  const tops = topsOf(rows, high, (row, before) => roomOver(looks(row), looks(before)));
  const { watch, from, to } = useRows(rows.length, high, left?.down ?? 0, tops);

  const open = (row: FindRow | undefined, keep = false) => {
    if (row?.is === "file") openFile(workspaceId, { envId, path: row.path, side, keep });
    if (row?.is === "line") openFile(workspaceId, { envId, path: row.path, line: row.line.line, column: (row.line.ranges[0]?.[0] ?? 0) + 1, side, keep });
  };
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing) return;
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (by) {
      let next = at + by;
      while (rows[next] && !picks(rows[next])) next += by;
      if (rows[next]) {
        setLit(rows[next]!.key);
        showAt(box.current!, tops[next]!, high);
      }
    } else if (event.key === "Enter") open(rows[at]);
    else return;
    event.preventDefault();
  });
  const take = useEffectEvent(field);
  useEffect(() => {
    const input = take();
    const hear = (event: KeyboardEvent) => press(event);
    input?.addEventListener("keydown", hear);
    return () => {
      input?.removeEventListener("keydown", hear);
      input?.removeAttribute("aria-activedescendant");
    };
  }, []);
  useEffect(() => {
    if (at >= 0) take()?.setAttribute("aria-activedescendant", `${id}-${at}`);
    else take()?.removeAttribute("aria-activedescendant");
  }, [id, at]);

  const looked = query.length < LEAST || (found?.query === query && sameMatching(found.matching, matching));
  return (
    <div
      ref={(element) => {
        box.current = element;
        return watch(element);
      }}
      id={id}
      role="listbox"
      aria-label="Found"
      className="lines"
    >
      <div role="none" className="lines-in" style={{ height: rows.length > 0 ? tops.at(-1) : 0 }}>
        {rows.slice(from, to).map((row, index) => (
          <Row key={row.key} envId={envId} id={`${id}-${from + index}`} row={row} lit={from + index === at} top={tops[from + index]!} onLight={() => setLit(row.key)} onPress={(twice) => open(row, twice)} />
        ))}
      </div>
      {rows.length === 0 && looked && (
        <div role="status" className="flex h-full flex-col">
          <Empty lead={<Icon name="search" />} title="Nothing found in these files">
            <Button onClick={() => openSearch(workspaceId, { side, words: query })}>Search everything</Button>
          </Empty>
        </div>
      )}
    </div>
  );
}

function Row({ id, envId, row, lit, top, onLight, onPress }: { id: string; envId: string; row: FindRow; lit: boolean; top: number; onLight: () => void; onPress: (twice: boolean) => void }) {
  if (row.is === "head" || row.is === "note") return <FoundHead top={top} note={row.is === "note"}>{row.text}</FoundHead>;
  return (
    <FoundRow id={id} top={top} lit={lit} onLight={onLight} onPress={onPress} carry={carries({ envId, path: row.path, name: fileOf(row.path), size: null, folder: false })}>
      {row.is === "file" ? <FoundFile path={row.path} folder={row.folder} /> : <FoundLine line={row.line} />}
    </FoundRow>
  );
}
