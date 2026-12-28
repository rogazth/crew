import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { byMouse, matches, PHONE } from "../lib/media";
import { Card, CardRow } from "./Card";
import { PickMark } from "./Checkbox";
import { SearchField } from "./Field";
import { Icon, type IconName } from "./Icon";
import { useLanding } from "./useLanding";

export type Choice = {
  id: string;
  /** What leads it: an icon, or a drawing of its own. None where the heading says it for all of them. */
  icon?: IconName | { logo: ReactNode };
  name: string;
  beside?: string | null | undefined;
  line?: string | null;
  /** Picked already. Undefined: it is not one that is picked. */
  on?: boolean;
  /** What it is already, in a word at its end. */
  said?: string | undefined;
  /** There is nothing to pick in it. */
  off?: boolean;
  /** A pick goes into it, to choose from what it holds. */
  opens?: boolean;
  /** It can only be gone into. */
  passes?: boolean;
  /** The heading over it, said by the first of the group: from it on, they are in a card of their own. */
  heading?: string;
  /** Before the heading: whose they are, drawn. */
  mark?: ReactNode;
};

type PickListProps = {
  label: string;
  hint: string;
  query: string;
  onQuery: (query: string) => void;
  /** What the list is of: another one starts from its top. */
  view: string;
  choices: readonly Choice[];
  /** Many can be picked, and each starts with its box. Of only one, the row that is picked is filled. */
  several?: boolean;
  /** Where a pick goes into them, a press on their box picks them. */
  onMark?: (id: string) => void;
  /** `again`: by the second press of a double one, or by a key held down. */
  onPick: (id: string, again: boolean) => void;
  /** With the arrows, in a list of places: into the one the keys are on, and out of the one it is in. */
  onOpen?: (id: string) => void;
  onLeave?: () => void;
  /** With Tab, the rest of the name being typed. */
  onComplete?: (id: string) => void;
  /** With ⌘ and Enter: the one the keys are on. Null: none, so where the list is. */
  onChoose?: (id: string | null) => void;
  /** With Enter, once the one the keys are on is picked, or they are on none: on with what was picked. */
  onGo?: (() => void) | undefined;
  /** Whether the first is lit before the person goes to one. */
  starts?: boolean;
  /** Over the field, when what comes first is not searching: the field then takes no keys of its own. */
  above?: ReactNode;
  /** Over the choices, and after them. */
  head?: ReactNode;
  children?: ReactNode;
};

/** A list to pick from, with a field that searches it, as wide and as high as what it is in: the list scrolls and the field stays. The keys stay in the field; one row is lit, by the arrows and the pointer alike. */
export function PickList({ label, hint, query, onQuery, view, choices, several = false, onMark, onPick, onOpen, onLeave, onComplete, onChoose, onGo, starts = true, above, head, children }: PickListProps) {
  const listId = useId();
  // Once nothing is over it, the keys are its.
  // On a phone the keyboard would be over what there is to choose.
  const types = !above && !matches(PHONE);
  const field = useLanding<HTMLInputElement>(types);
  const [lit, setLit] = useState<string | null>(null);
  const at = Math.max(starts ? 0 : -1, choices.findIndex((choice) => choice.id === lit));
  const rowId = (row: number) => `${listId}-${row}`;

  const move = (by: 1 | -1) => {
    const next = (Math.max(at, by < 0 ? 0 : -1) + by + choices.length) % choices.length;
    setLit(choices[next]!.id);
    document.getElementById(rowId(next))?.scrollIntoView({ block: "nearest" });
  };

  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const here = choices[at];
    const { key, currentTarget: input } = event;
    // Held down, it empties the field and goes no further.
    if ((key === "ArrowLeft" || (key === "Backspace" && !event.repeat)) && !query && onLeave) onLeave();
    else if (key === "Enter" && (event.metaKey || event.ctrlKey) && onChoose) {
      if (!event.repeat) onChoose(here?.id ?? null);
    } else if (key === "ArrowDown" && choices.length) move(1);
    else if (key === "ArrowUp" && choices.length) move(-1);
    else if (key === "Enter" && onGo && (!here || here.on)) {
      if (!event.repeat) onGo();
    } else if (!here) return;
    else if (key === "Tab" && !event.shiftKey && query && onComplete) onComplete(here.id);
    else if (key === "Enter") {
      if (!here.off) onPick(here.id, event.repeat);
    } else if (key === "ArrowRight" && onOpen && input.selectionEnd === query.length) onOpen(here.id);
    else return;
    event.preventDefault();
  };

  return (
    <>
      {above && <div className="mb-3 flex-none">{above}</div>}
      <SearchField
        ref={field}
        data-find
        data-first={types || undefined}
        autoFocus={types}
        role="combobox"
        aria-label={hint}
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={choices[at] && rowId(at)}
        data-own-submit={onChoose && ""}
        placeholder={hint}
        value={query}
        onChange={(event) => {
          setLit(null);
          onQuery(event.target.value);
        }}
        onKeyDown={press}
      />
      {/* The room at its sides is for the hairlines of what it holds. With nothing in it, it takes none. */}
      <div key={view} data-fade className="-mx-1 flex [&:not(:has(>:not([role=listbox]:empty)))]:hidden min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-1 pt-3 pb-1 in-data-flat:-mx-2 in-data-flat:px-2 [scrollbar-width:none]">
        {head}
        <div id={listId} role="listbox" aria-label={label} aria-multiselectable={several || undefined} className="flex flex-col gap-5 empty:hidden">
          {groupsOf(choices).map(({ heading, mark, first, rows }) => (
            <div key={rows[0]!.id} role="group" aria-label={heading} className="flex flex-col gap-2">
              {heading && (
                <span aria-hidden className="flex items-center gap-1.5 px-3 in-data-flat:px-0 text-small font-medium text-t3">
                  {mark}
                  <span className="truncate">{heading}</span>
                </span>
              )}
              <Card>
                {rows.map((choice, row) => (
                  <CardRow
                    key={choice.id}
                    id={rowId(first + row)}
                    role="option"
                    aria-selected={choice.on ?? false}
                    aria-disabled={choice.off || undefined}
                    data-fill={several ? undefined : "one"}
                    mark={several && choice.on !== undefined && <Box choice={choice} onMark={onMark} />}
                    off={choice.off ?? false}
                    title={choice.name}
                    className="scroll-my-4"
                    {...(choice.icon && { lead: choice.icon })}
                    name={choice.name}
                    beside={choice.beside}
                    fact={choice.line}
                    lit={first + row === at}
                    // The keys stay in the field.
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={(event) => byMouse(event) && (event.movementX || event.movementY) && setLit(choice.id)}
                    onClick={(event) => !choice.off && onPick(choice.id, event.detail > 1)}
                  >
                    {choice.said && <span className="flex-none text-label text-t3">{choice.said}</span>}
                    {choice.opens && <Icon name="chevron-right" size={14} className="flex-none text-faint in-data-flat:-mr-[4.8px]" />}
                  </CardRow>
                ))}
              </Card>
            </div>
          ))}
        </div>
        {children}
      </div>
    </>
  );
}

/** As high as its row, and out to its edge: it is easy to press where the rest of the row goes into it. */
function Box({ choice: { id, on = false, said, off = false, opens = false, passes = false }, onMark }: { choice: Choice; onMark: ((id: string) => void) | undefined }) {
  const own = opens && !passes && onMark;
  return (
    <span
      className={`-mr-2.5 -ml-2 grid flex-none place-items-center pr-2.5 pl-2 ${off || passes ? "opacity-45" : ""}`}
      {...(own && {
        onClick: (event) => {
          event.stopPropagation();
          own(id);
        },
      })}
    >
      {/* What is in already is said at its end, and is not to be picked. */}
      <PickMark on={on || (off && said !== undefined)} />
    </span>
  );
}

/** The choices as they are drawn, a card a group, and where each group starts among them all. */
function groupsOf(choices: readonly Choice[]) {
  const groups: { heading: string | undefined; mark: ReactNode; first: number; rows: Choice[] }[] = [];
  choices.forEach((choice, first) => {
    if (choice.heading || !groups.length) groups.push({ heading: choice.heading, mark: choice.mark, first, rows: [] });
    groups.at(-1)!.rows.push(choice);
  });
  return groups;
}
