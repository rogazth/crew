import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { Card, CardRow } from "./Card";
import { SearchField } from "./Field";
import { Icon, type IconName } from "./Icon";
import { useLanding } from "./useLanding";

export type Choice = {
  id: string;
  icon: IconName;
  name: string;
  beside?: string | null | undefined;
  line?: string | null;
  /** Picked already. */
  on?: boolean;
  /** A pick goes into it, to choose from what it holds. */
  opens?: boolean;
  /** The heading over it, said by the first of the group: from it on, they are in a card of their own. */
  heading?: string;
};

type PickListProps = {
  label: string;
  hint: string;
  query: string;
  onQuery: (query: string) => void;
  /** What the list is of: another one starts from its top. */
  view: string;
  choices: readonly Choice[];
  onPick: (id: string) => void;
  /** With the arrows, in a list of places: into the one the keys are on, and out of the one it is in. */
  onOpen?: (id: string) => void;
  onLeave?: () => void;
  /** Over the field, when what comes first is not searching: the field then takes no keys of its own. */
  above?: ReactNode;
  /** Over the choices, and after them. */
  head?: ReactNode;
  children?: ReactNode;
};

/** A list to pick from, with a field that searches it, as wide and as high as what it is in: the list scrolls and the field stays. The keys stay in the field; one row is lit, by the arrows and the pointer alike. */
export function PickList({ label, hint, query, onQuery, view, choices, onPick, onOpen, onLeave, above, head, children }: PickListProps) {
  const listId = useId();
  // Once nothing is over it, the keys are its.
  const field = useLanding<HTMLInputElement>(!above);
  const [lit, setLit] = useState<string | null>(null);
  const at = Math.max(0, choices.findIndex((choice) => choice.id === lit));
  const rowId = (row: number) => `${listId}-${row}`;

  const move = (by: 1 | -1) => {
    const next = (at + by + choices.length) % choices.length;
    setLit(choices[next]!.id);
    document.getElementById(rowId(next))?.scrollIntoView({ block: "nearest" });
  };

  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const here = choices[at];
    const { key, currentTarget: input } = event;
    if (key === "ArrowLeft" && !query && onLeave) onLeave();
    else if (!here) return;
    else if (key === "ArrowDown") move(1);
    else if (key === "ArrowUp") move(-1);
    else if (key === "Enter") onPick(here.id);
    else if (key === "ArrowRight" && onOpen && input.selectionEnd === query.length) onOpen(here.id);
    else return;
    event.preventDefault();
  };

  return (
    <>
      {above && <div className="mb-3 flex-none">{above}</div>}
      <SearchField
        ref={field}
        autoFocus={!above}
        role="combobox"
        aria-label={hint}
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={choices.length ? rowId(at) : undefined}
        placeholder={hint}
        value={query}
        onChange={(event) => {
          setLit(null);
          onQuery(event.target.value);
        }}
        onKeyDown={press}
      />
      {/* The room at its sides is for the hairlines of what it holds. */}
      <div key={view} data-fade className="-mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-1 pt-3 pb-1 [scrollbar-width:none]">
        {head}
        <div id={listId} role="listbox" aria-label={label} aria-multiselectable className="flex flex-col gap-5 empty:hidden">
          {groupsOf(choices).map(({ heading, first, rows }) => (
            <div key={rows[0]!.id} role="group" aria-label={heading} className="flex flex-col gap-2">
              {heading && (
                <span aria-hidden className="leading-5 font-medium text-t1">
                  {heading}
                </span>
              )}
              <Card>
                {rows.map((choice, row) => (
                  <CardRow
                    key={choice.id}
                    id={rowId(first + row)}
                    role="option"
                    aria-selected={choice.on ?? false}
                    title={choice.name}
                    className="scroll-my-4"
                    lead={choice.icon}
                    name={choice.name}
                    beside={choice.beside}
                    fact={choice.line}
                    lit={first + row === at}
                    // The keys stay in the field.
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerMove={(event) => (event.movementX || event.movementY) && setLit(choice.id)}
                    onClick={() => onPick(choice.id)}
                  >
                    <span className="grid w-4 flex-none justify-items-end">
                      {choice.on ? <Icon name="check" size={15} /> : choice.opens && <Icon name="chevron-right" size={14} className="text-faint" />}
                    </span>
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

/** The choices as they are drawn, a card a group, and where each group starts among them all. */
function groupsOf(choices: readonly Choice[]) {
  const groups: { heading: string | undefined; first: number; rows: Choice[] }[] = [];
  choices.forEach((choice, first) => {
    if (choice.heading || !groups.length) groups.push({ heading: choice.heading, first, rows: [] });
    groups.at(-1)!.rows.push(choice);
  });
  return groups;
}
