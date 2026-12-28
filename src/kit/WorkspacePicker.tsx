import { useId, useRef, useState, type KeyboardEvent } from "react";
import { byMouse, matches, PHONE } from "../lib/media";
import { ALL_WORKSPACES, findWorkspaces, hasWords, type WorkspaceRow } from "../lib/workspaceRows";
import { PickMark } from "./Checkbox";
import { useChosenLook } from "./chosenLook";
import { Clear } from "./Clear";
import { Glide } from "./Glide";
import { Icon } from "./Icon";
import { FIND, ITEM } from "./popup";
import { WorkspaceLine } from "./WorkspaceLine";

/** Past these there is a search. */
const FEW = 8;
/** Letters typed one after another are one word until they stop. */
const WORD_MS = 700;

type WorkspacePickerProps = {
  workspaces: readonly WorkspaceRow[];
  /** Those that are chosen; null is every one, those to come too. */
  chosen: readonly string[] | null;
  /** Many can be chosen, and choosing one closes nothing. Of only one, the chosen row is filled. */
  several?: boolean;
  /** “All workspaces” can be chosen, over them. */
  all?: boolean;
  /** One was pressed; null is every one. */
  onPick: (id: string | null) => void;
};

/** Where a workspace is chosen, one or several: in a PopCard, from any button. The rows are state’s (`useWorkspaceRows`). */
export function WorkspacePicker({ workspaces, chosen, several = false, all = false, onPick }: WorkspacePickerProps) {
  const [query, setQuery] = useState("");
  const [lit, setLit] = useState<{ at: number; byKeys: boolean } | null>(null);
  const [focused, setFocused] = useState(false);
  const typed = useRef({ text: "", when: 0 });
  const list = useId();
  const boxes = useChosenLook((state) => state.look === "checkbox") && several;

  const many = workspaces.length > FEW;
  const lines: (WorkspaceRow | null)[] = [...(all && hasWords(ALL_WORKSPACES, query) ? [null] : []), ...findWorkspaces(workspaces, query)];
  const isOn = (line: WorkspaceRow | null) => chosen === null || (line !== null && chosen.includes(line.id));
  const at = Math.min(lit?.at ?? (query ? 0 : Math.max(0, lines.findIndex(isOn))), lines.length - 1);
  /** With the focus somewhere else in the card, no line is where the keys are. */
  const shown = focused || lit ? at : -1;
  const active = lines.length > 0 ? `${list}-${at}` : undefined;

  const pick = () => at >= 0 && onPick(lines[at]?.id ?? null);
  const go = (next: number) => {
    setLit({ at: next, byKeys: true });
    document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  /** Without a search, letters go to the next one that starts with them. */
  const jump = (letter: string, when: number) => {
    const { text, when: last } = typed.current;
    const word = when - last < WORD_MS ? text + letter : letter;
    typed.current = { text: word, when };
    // The same letter again is the next of its own.
    const same = [...word].every((one) => one === letter);
    const from = same ? at + 1 : at;
    const starts = lines.map((line) => (line?.name ?? ALL_WORKSPACES).toLowerCase().startsWith(same ? letter : word));
    const found = lines.map((_, by) => (from + by) % lines.length).find((place) => starts[place]);
    if (found !== undefined) go(found);
  };
  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey || lines.length === 0) return;
    const { key } = event;
    const goesOn = !many && key === " " && event.timeStamp - typed.current.when < WORD_MS;
    if (key === "ArrowDown") go((at + 1) % lines.length);
    else if (key === "ArrowUp") go((at - 1 + lines.length) % lines.length);
    else if (key === "Enter") pick();
    // In a name that is being typed it is a space.
    else if (key === " " && !goesOn && (!query || lit?.byKeys)) pick();
    else if (many) return;
    else if (key === "Home") go(0);
    else if (key === "End") go(lines.length - 1);
    else if (key.length === 1) jump(key.toLowerCase(), event.timeStamp);
    else return;
    event.preventDefault();
  };
  const keys = {
    onKeyDown: press,
    onFocus: () => setFocused(true),
    onBlur: () => {
      setFocused(false);
      setLit(null);
    },
  };

  return (
    <>
      {many && (
        <label data-find className={`${FIND} -mx-1 mb-1 first:-mt-1`}>
          <Icon name="search" size={15} />
          <input
            autoFocus={!matches(PHONE)}
            role="combobox"
            aria-label="Search workspaces"
            aria-expanded
            aria-controls={list}
            aria-activedescendant={active}
            placeholder="Search workspaces"
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(event) => {
              setLit(null);
              setQuery(event.target.value);
            }}
            className="min-w-0 flex-1 text-t1 outline-none placeholder:text-t3"
            {...keys}
          />
          <Clear />
        </label>
      )}
      <div
        id={list}
        ref={(rows) => rows?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" })}
        role="listbox"
        aria-label="Workspaces"
        aria-multiselectable={several || undefined}
        data-fade
        className={`relative flex min-h-16 flex-col gap-px overflow-y-auto outline-none [--lead:20px] [scrollbar-width:none] ${many ? "h-64" : ""}`}
        {...(!many && { tabIndex: 0, "aria-activedescendant": active, ...keys })}
        onPointerLeave={() => lit && !lit.byKeys && !focused && setLit(null)}
      >
        <Glide />
        {lines.map((line, place) => (
          <div
            key={line?.id ?? "all"}
            id={`${list}-${place}`}
            role="option"
            aria-selected={isOn(line)}
            data-fill={boxes ? undefined : several ? "several" : "one"}
            title={[line?.name ?? ALL_WORKSPACES, line?.place].filter(Boolean).join(", ")}
            // A line is between it and the rest.
            data-apart={line === null ? "" : undefined}
            data-highlighted={place === shown ? "" : undefined}
            className={`${ITEM} ${line === null && lines.length > 1 ? "mb-2 after:absolute after:inset-x-1.5 after:-bottom-1 after:h-px after:bg-line" : ""}`}
            // The keys stay where they are.
            onMouseDown={(event) => event.preventDefault()}
            onPointerMove={(event) => byMouse(event) && (event.movementX || event.movementY) && setLit({ at: place, byKeys: false })}
            onClick={() => onPick(line?.id ?? null)}
          >
            {boxes && <PickMark on={isOn(line)} />}
            <WorkspaceLine workspace={line} />
          </div>
        ))}
        {lines.length === 0 && <p className="px-2 py-4 text-center text-t3">No workspace is called that</p>}
      </div>
    </>
  );
}
