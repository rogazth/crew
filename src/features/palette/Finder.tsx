import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Clear } from "../../kit/Clear";
import { failureText } from "../../lib/failure";
import { PRETENDS } from "../../lib/pretend";
import { onShelf, shelfNow } from "../../state/paletteFiles";
import { onMoreToFind } from "../../state/paletteReach";
import type { TabSide } from "../../state/tabs";
import { everythingFor, filesFound } from "./files";
import { colsFor, rowId } from "./geometry";
import type { Group, Item, Window } from "./item";
import { look, lookAgain, NEW } from "./offered";
import { PaletteField } from "./PaletteField";
import { PaletteList } from "./PaletteList";
import { Problem } from "./Problem";
import * as shape from "./shape.pretend";
import { useSaid } from "./useSaid";
import { walk } from "./walk";

type FinderProps = {
  window: Window;
  onRename: (sessionId: string) => void;
  /** `gone`: it left for somewhere else. */
  onDone: (gone: boolean) => void;
};

const useHasTiles: () => boolean = PRETENDS ? shape.useHasTiles : () => true;

const LABEL = "Search chats, files, places and actions";

/** With Command, or Control off a Mac, a chat or a place opens on the right side. */
const sideOf = ({ metaKey, ctrlKey }: KeyboardEvent | MouseEvent): TabSide | undefined => (metaKey || ctrlKey ? "right" : undefined);

/** The palette's field and what answers to it. The keys stay in the field; one row is lit, by them and by the pointer alike. */
export function Finder({ window, onRename, onDone }: FinderProps) {
  const listId = useId();
  const [text, setText] = useState("");
  const query = text.trim();
  const [seen, setSeen] = useState(() => look("", window));
  /** The files there were to find when it was typed. `late`: they came after, and go under what there was. */
  const [shelf, setShelf] = useState(() => ({ held: shelfNow(), late: false }));
  const { said, sent, settled } = useSaid(query);
  const [lit, setLit] = useState<string | null>(null);
  /** The tile that was lit last. */
  const [lastTile, setLastTile] = useState(0);
  const hasTiles = useHasTiles();
  const [problem, setProblem] = useState<string | null>(null);
  /** At work on what was picked, or done with it and leaving: another press is not another pick. */
  const busy = useRef(false);
  /** Enter came before what it is for: what was said is still being looked for. */
  const early = useRef<{ query: string; side: TabSide | undefined } | null>(null);

  const named = query ? (seen.groups[0]?.items ?? []) : [];
  const files = filesFound(query, shelf.held, sent);
  const inFiles: Group = { label: "Files", items: files };
  const inChats: Group = { label: "Messages", items: said };
  const found = (query ? [...seen.groups, ...(shelf.late ? [inChats, inFiles] : [inFiles, inChats])] : seen.groups).filter(({ items }) => items.length > 0);
  const some = found.length > 0;
  // Said once it is known, and until something is found: not again after each letter.
  const [none, setNone] = useState(false);
  if (none ? some || !query : query && settled && !some) setNone(!none);
  const all = everythingFor(query, none);
  const groups = query && (all || none) ? [...found, { label: none ? "Nothing found" : null, items: all ? [all] : [] }] : found;
  const rows = groups.flatMap(({ items }) => items);
  const litAt = rows.findIndex(({ key }) => key === lit);
  const at = litAt < 0 ? 0 : litAt;
  // What is typed is answered with rows.
  const tiles = hasTiles && !query && groups[0]?.label === NEW ? groups[0].items.length : 0;
  const cols = tiles > 0 ? colsFor(tiles) : 0;
  if (at < tiles && lastTile !== at) setLastTile(at);

  const write = (next: string) => {
    const now = next.trim();
    setText(next);
    setProblem(null);
    if (now === query) return;
    early.current = null;
    setLit(null);
    setSeen(look(now, window));
    setShelf({ held: shelfNow(), late: false });
    const list = document.getElementById(listId)?.parentElement;
    if (list) list.scrollTop = 0;
  };

  const more = useEffectEvent(() => {
    const now = lookAgain(seen, query, window);
    if (now === seen) return;
    setSeen(now);
    // What Enter would do stays what it was, also under a group that was not there.
    if (!query && rows[at]) setLit(rows[at].key);
  });
  useEffect(() => onMoreToFind(() => more()), []);
  const moreFiles = useEffectEvent(() => {
    const held = shelf.held ? null : shelfNow();
    if (held) setShelf({ held, late: said.length > 0 });
  });
  useEffect(() => onShelf(() => moreFiles()), []);

  const run = async ({ does }: Item, side?: TabSide) => {
    if (busy.current) return;
    if ("rename" in does) return onRename(does.rename);
    busy.current = true;
    if ("go" in does) {
      onDone(true);
      return does.go(side);
    }
    setProblem(null);
    try {
      await does.act();
      onDone(false);
    } catch (failure) {
      setProblem(failureText(failure));
      busy.current = false;
    }
  };

  const enter = (side: TabSide | undefined) => {
    const row = rows[at];
    // A line from the search before, that nobody chose, is not what is asked for.
    if (query && !settled && (!row || (lit === null && named.length + files.length === 0))) early.current = { query, side };
    else if (row) void run(row, side);
  };
  const arrive = useEffectEvent(() => {
    const press = early.current;
    early.current = null;
    if (press?.query === query && some && rows[0]) void run(rows[0], press.side);
  });
  useEffect(() => {
    if (settled) arrive();
  }, [settled]);

  const move = (to: number) => {
    const row = rows.at(to);
    if (!row) return;
    early.current = null;
    setLit(row.key);
    document.getElementById(rowId(listId, row.key))?.scrollIntoView({ block: "nearest" });
  };
  const moveGroup = (by: 1 | -1) => {
    const firsts = groups.map((_, group) => groups.slice(0, group).reduce((sum, { items }) => sum + items.length, 0));
    const group = firsts.findLastIndex((first) => first <= at);
    const to = firsts.at((group + by) % groups.length) ?? 0;
    // As much of the group as fits, and then its first row.
    if (rows[to]) document.getElementById(rowId(listId, rows[to].key))?.parentElement?.scrollIntoView({ block: "nearest" });
    move(to);
  };

  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    const held = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey;
    const to = held && !/Up|Down/.test(key) ? null : walk(key, at, { all: rows.length, tiles, cols, last: lastTile });
    if (window.searching(event.nativeEvent)) {
      if (all && !event.repeat) void run(all);
    } else if (key === "Escape" && text) write("");
    else if (to !== null) move(to);
    else if (key === "Tab") moveGroup(event.shiftKey ? -1 : 1);
    else if (key === "Home" && !text) move(0);
    else if (key === "End" && !text) move(-1);
    else if (key === "Enter") enter(sideOf(event));
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const results = found.reduce((sum, { items }) => sum + items.length, 0);
  const count = results === 1 ? "1 result" : `${results} results`;
  return (
    <>
      <PaletteField
        icon="search"
        role="combobox"
        aria-label={LABEL}
        aria-autocomplete="list"
        aria-expanded={rows.length > 0}
        aria-controls={listId}
        aria-activedescendant={rows[at] && rowId(listId, rows[at].key)}
        placeholder={LABEL}
        value={text}
        onChange={(event) => write(event.target.value)}
        onKeyDown={press}
      >
        <Clear />
      </PaletteField>
      <PaletteList
        id={listId}
        groups={groups}
        cols={cols}
        window={window}
        at={at}
        view={query}
        onLight={setLit}
        onPick={(item, event) => void run(item, sideOf(event))}
      />
      {problem && <Problem>{problem}</Problem>}
      <p role="status" className="sr-only">
        {query && settled ? (none ? "Nothing found" : count) : ""}
      </p>
    </>
  );
}
