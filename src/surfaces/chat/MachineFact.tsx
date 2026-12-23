// The machine a new session starts on, as a fact on its first screen that opens
// the list of them, each with how it stands for this workspace; the ones it
// isn't on come apart, and picking one there puts it on it. The same list, keys
// and focus as the worktree's.
import { Popover } from "@base-ui/react/popover";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { EnvGlyph } from "../../chrome/EnvBits";
import { GroupHeader, ListNote, PopupSearch, ROW } from "../../chrome/kit";
import { useNow } from "../../hooks/useNow";
import { LOCAL } from "../../lib/client/route";
import { fuzzyMatch } from "../../lib/fuzzy";
import { machineNote, pickable, type StartMachine } from "../../lib/startMachine";

type KeyDown = KeyboardEvent<HTMLDivElement> & { preventBaseUIHandler?: () => void };

export function MachineFact({
  machines,
  current,
  onPick,
}: {
  machines: StartMachine[];
  current: StartMachine;
  onPick: (envId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** What had the keyboard when it opened, to give it back. */
  const back = useRef<HTMLElement | null>(null);
  const now = useNow(60_000, open);

  const needle = query.trim();
  const found = needle
    ? machines
        .map((item, at) => ({ item, at, hit: fuzzyMatch(needle, item.name) }))
        .filter((row) => row.hit !== null)
        .sort((a, b) => b.hit!.score - a.hit!.score || a.at - b.at)
        .map((row) => row.item)
    : machines;
  const rows = [...found.filter((item) => item.here), ...found.filter((item) => !item.here)];
  const active = rows.length === 0 ? -1 : Math.min(cursor, rows.length - 1);
  const currentIndex = Math.max(0, (needle ? machines : rows).findIndex((item) => item.envId === current.envId));

  const openChange = (next: boolean) => {
    if (next) {
      back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQuery("");
      setCursor(currentIndex);
    }
    setOpen(next);
  };

  useEffect(() => {
    if (!open || active < 0) return;
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, needle]);

  const pick = (item: StartMachine) => {
    if (!pickable(item)) return;
    setOpen(false);
    // The current one picked again is still a pick: it is the one to remember.
    onPick(item.envId);
  };

  const onKeyDown = (event: KeyDown) => {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      event.preventBaseUIHandler?.();
      setQuery("");
      setCursor(currentIndex);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setCursor(Math.max(0, Math.min(rows.length - 1, (active < 0 ? 0 : active) + step)));
      return;
    }
    if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      pick(rows[active]!);
    }
  };

  return (
    <Popover.Root open={open} onOpenChange={openChange} modal={false}>
      <Popover.Trigger data-machine-fact className="ds-fact ds-fact-button min-w-0" title={`Runs on ${current.name}. Choose another machine`}>
        <EnvGlyph remote={current.envId !== LOCAL} className="size-3.5" />
        <span className="max-w-56 truncate">{current.name}</span>
        <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="center" sideOffset={6} className="z-50">
          <Popover.Popup
            initialFocus={search}
            finalFocus={() => back.current ?? true}
            onKeyDown={onKeyDown}
            className="flex max-h-[min(360px,70vh)] w-72 origin-(--transform-origin) flex-col overflow-hidden rounded-xl bg-surface text-text shadow-float outline-none transition-[opacity,scale] duration-100 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0"
          >
            <PopupSearch
              ref={search}
              value={query}
              placeholder="Start this session on…"
              aria-label="Search machines"
              onChange={(event) => {
                setQuery(event.target.value);
                setCursor(event.target.value.trim() ? 0 : currentIndex);
              }}
              onClear={() => {
                setQuery("");
                setCursor(currentIndex);
                search.current?.focus();
              }}
            />
            <div ref={list} role="listbox" aria-label="Machines" className="min-h-0 flex-1 overflow-y-auto p-1">
              {rows.length === 0 && <ListNote />}
              {rows.map((item, index) => {
                const note = machineNote(item, now);
                const off = !pickable(item);
                const added = item.state === "setup";
                return (
                  <Fragment key={item.envId}>
                    {!item.here && (index === 0 || rows[index - 1]!.here) && <GroupHeader>Not on these machines</GroupHeader>}
                    <div
                      role="option"
                      aria-selected={index === active}
                      aria-disabled={off || undefined}
                      data-index={index}
                      data-highlighted={index === active ? "" : undefined}
                      onMouseMove={() => index !== active && setCursor(index)}
                      onClick={() => pick(item)}
                      title={added ? `Put this workspace on ${item.name}` : note ? `${item.name}: ${note}` : item.name}
                      className={`${ROW} ${note ? "h-auto! py-1.5" : ""} ${off ? "text-text-muted" : ""}`}
                    >
                      <EnvGlyph remote={item.envId !== LOCAL} className={`size-3.5 ${off ? "opacity-50" : ""}`} />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{item.name}</span>
                        {note && <span className="truncate text-[11.5px] text-text-muted">{note}</span>}
                      </span>
                      {added ? (
                        <span className="shrink-0 rounded-md bg-text/6 px-2 py-0.5 text-[12px] font-medium">Set up</span>
                      ) : (
                        <CheckIcon className={`size-4 shrink-0 ${item.envId === current.envId ? "" : "invisible"}`} />
                      )}
                    </div>
                  </Fragment>
                );
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
