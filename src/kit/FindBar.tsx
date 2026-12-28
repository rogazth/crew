import { useEffect, useEffectEvent, useRef, type KeyboardEvent } from "react";
import { holdBar } from "./findBars";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { useAsked } from "./useAsked";

type FindBarProps = {
  /** What it looks in: "Find in terminal". */
  label: string;
  query: string;
  /** The match that is shown, from 1, and how many there are. Null until it has looked. */
  found: { at: number; count: number } | null;
  /** Changes each time it is asked for again: the keys go back to the field, with its words selected. */
  asked: number;
  onQuery: (query: string) => void;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
};

/** What ⌘F opens over a page that is `relative`: the words, and the way from one match to the next. */
export function FindBar({ label, query, found, asked, onQuery, onStep, onClose }: FindBarProps) {
  const field = useRef<HTMLInputElement>(null);
  useAsked(field, asked);
  const step = useEffectEvent(onStep);
  useEffect(() => holdBar(field.current!.closest("search")!, (by) => step(by)), []);
  const none = !found || found.count === 0;
  const press = (event: KeyboardEvent) => {
    // The field's own keys: the page behind must not hear them.
    if (event.key === "Enter" && !event.nativeEvent.isComposing) onStep(event.shiftKey ? -1 : 1);
    else if (event.key === "Escape") onClose();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <search
      aria-label={label}
      data-find-bar
      onKeyDown={press}
      className="no-drag absolute top-2 right-3 z-20 flex w-72 max-w-[calc(100%-1.5rem)] items-center gap-0.5 rounded-r3 bg-pop p-1 shadow-float transition-opacity duration-120 ease-out starting:opacity-0"
    >
      <label className="flex h-7 min-w-0 flex-1 items-center gap-2 pl-2 text-t3">
        <Icon name="search" size={15} />
        <input
          ref={field}
          type="text"
          aria-label={label}
          placeholder="Find"
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          className="min-w-0 flex-1 text-t1 outline-none placeholder:text-t3"
        />
      </label>
      <span role="status" className="px-1.5 text-small whitespace-nowrap text-t3 tabular-nums">
        {query && found && (none ? "None" : `${found.at} of ${found.count}`)}
      </span>
      <IconButton icon="chevron-up" label="Previous match" disabled={none} onClick={() => onStep(-1)} />
      <IconButton icon="chevron-down" label="Next match" disabled={none} onClick={() => onStep(1)} />
      <IconButton icon="x" label="Close" onClick={onClose} />
    </search>
  );
}
