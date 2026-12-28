import { Popover } from "@base-ui/react/popover";
import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { byMouse, matches, PHONE } from "../lib/media";
import { Button } from "./Button";
import { Clear } from "./Clear";
import { Glide } from "./Glide";
import { Icon, type IconName } from "./Icon";
import { Lead, MenuHead } from "./Menu";
import { PopCard } from "./PopCard";
import { FIND, ITEM, LINE, LIST } from "./popup";

/** One that is there already and is not used here. */
export type Addable = {
  id: string;
  picture: ReactNode;
  name: string;
  line?: string | null;
  /** It can't be added now: its line says why. */
  off?: boolean;
};
/** A way to get one that is not there yet. */
export type Way = { icon: IconName; name: string; go: () => void };

type AddCardProps = {
  /** What is looked for among them, once they are many. */
  hint: string;
  rows: readonly Addable[];
  /** What the rows are, when they are not what is there already. */
  heading?: string;
  ways: readonly Way[];
  align?: "start" | "end";
  /** It adds to one part of a page, which has a main button of its own. */
  part?: boolean;
  onAdd: (id: string) => void;
};

/** From how many on there is a field that finds one. */
const MANY = 7;

/** The way to add to what a page lists: first what is there already, by a press, and under a line what is new. With one lone way there is nothing to choose, and it is gone to at once. */
export function AddCard({ align = "end", part = false, ...choices }: AddCardProps) {
  const [open, setOpen] = useState(false);
  const { rows, ways } = choices;
  const lone = rows.length === 0 && ways.length === 1 ? ways[0]! : null;
  return (
    <Popover.Root open={open && !lone} onOpenChange={(next) => (lone ? next && lone.go() : setOpen(next))}>
      <Popover.Trigger render={<Button look={part ? "raised" : "main"} small={part} icon="plus" />}>Add</Popover.Trigger>
      <PopCard label="Add" align={align} className="w-72">
        <Choices {...choices} onDone={() => setOpen(false)} />
      </PopCard>
    </Popover.Root>
  );
}

function Choices({ hint, rows, heading, ways, onAdd, onDone }: Omit<AddCardProps, "align" | "part"> & { onDone: () => void }) {
  const [query, setQuery] = useState("");
  const [lit, setLit] = useState<string | null>(null);
  const list = useId();
  const many = rows.length >= MANY;
  const wanted = query.trim().toLowerCase();
  const found = rows.filter(({ name, line }) => `${name} ${line ?? ""}`.toLowerCase().includes(wanted));
  const picks = [...found.flatMap(({ id, off }) => (off ? [] : [{ key: `row ${id}`, go: () => onAdd(id) }])), ...ways.map(({ name, go }) => ({ key: `way ${name}`, go }))];
  // Looked for, the first one that is found is what Enter adds.
  const now = picks.find(({ key }) => key === lit)?.key ?? (many ? picks[0]?.key : null) ?? null;
  const idOf = (key: string) => `${list} ${key}`.replace(/\s+/g, "-");

  const pick = (key: string | null) => {
    const one = picks.find((other) => other.key === key);
    if (!one) return;
    onDone();
    one.go();
  };
  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (by) {
      const at = picks.findIndex(({ key }) => key === now);
      const next = picks.at(at < 0 && by < 0 ? -1 : (at + by) % picks.length)!;
      setLit(next.key);
      document.getElementById(idOf(next.key))?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      if (!event.repeat) pick(now);
    } else return;
    event.preventDefault();
  };
  const holds = { role: many ? "combobox" : "listbox", "aria-activedescendant": now ? idOf(now) : undefined, onKeyDown: press } as const;
  const option = (key: string, off = false) => ({
    id: idOf(key),
    role: "option",
    "aria-selected": key === now,
    "aria-disabled": off || undefined,
    "data-highlighted": key === now ? "" : undefined,
    onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
    onPointerMove: (event: { pointerType: string }) => byMouse(event) && !off && key !== lit && setLit(key),
    onClick: () => !off && pick(key),
  });

  const all = (
    <>
      {heading && <MenuHead>{heading}</MenuHead>}
      {found.length > 0 && (
        <div role="group" aria-label={heading ?? "There already"} data-fade className={LIST}>
          <Glide />
          {found.map(({ id, picture, name, line, off = false }) => (
            <div key={id} {...option(`row ${id}`, off)} title={line ? `${name}, ${line}` : name} className="relative flex h-12 flex-none items-center gap-2.5 rounded-r2 pr-2.5 pl-1.5">
              <span className={`flex-none ${off ? "opacity-60" : ""}`}>{picture}</span>
              <span className="flex min-w-0 flex-1 flex-col leading-4.5">
                <span className={`truncate font-medium ${off ? "text-t3" : ""}`}>{name}</span>
                {line && <span className="truncate text-label text-t3">{line}</span>}
              </span>
            </div>
          ))}
        </div>
      )}
      {rows.length > 0 && found.length === 0 && (
        <span role="status" className="px-2.5 py-2 text-t3">
          Nothing found
        </span>
      )}
      {rows.length > 0 && <span aria-hidden className={LINE} />}
      <div role="group" aria-label="New" className={LIST}>
        <Glide />
        {ways.map(({ icon, name }) => (
          <div key={name} {...option(`way ${name}`)} className={ITEM}>
            <Lead>
              <Icon name={icon} size={15} />
            </Lead>
            <span className="min-w-0 flex-1 truncate">{name}</span>
          </div>
        ))}
      </div>
    </>
  );
  if (!many)
    return (
      <div tabIndex={0} aria-label="Add" className="flex min-h-0 flex-col outline-none" {...holds}>
        {all}
      </div>
    );
  return (
    <>
      <label data-find className={`${FIND} -mx-1 -mt-1 mb-1`}>
        <Icon name="search" size={15} />
        <input
          autoFocus={!matches(PHONE)}
          aria-label={hint}
          aria-expanded
          aria-controls={list}
          placeholder={hint}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setLit(null);
            setQuery(event.target.value);
          }}
          className="min-w-0 flex-1 text-t1 outline-none placeholder:text-t3"
          {...holds}
        />
        <Clear />
      </label>
      <div id={list} role="listbox" aria-label="Add" className="flex min-h-0 flex-col">
        {all}
      </div>
    </>
  );
}
