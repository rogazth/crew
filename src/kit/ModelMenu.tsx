import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from "react";
import { atSpeed, effortOf, EFFORTS, modelOf, providerName, searchModels, speedsOf, withModel, type Choice, type Listed, type ModelRow } from "../lib/models";
import { byMouse, matches, PHONE } from "../lib/media";
import { Clear } from "./Clear";
import { Dial } from "./Dial";
import { Glide } from "./Glide";
import { Icon } from "./Icon";
import { Mark } from "./Mark";
import { Lead } from "./Menu";
import { FIND, ITEM } from "./popup";
import { Switch } from "./Switch";

type ModelMenuProps = {
  /** Every model there is to choose from. */
  rows: readonly ModelRow[];
  choice: Choice;
  listed: Listed;
  /** Without how quickly it is served: whoever keeps the choice does not keep that. */
  noSpeed?: boolean;
  onChange: (change: (choice: Choice) => Choice) => void;
  onDone: () => void;
};

/** The models, in one list with a search, and under it how hard the chosen one thinks and how quickly it is served. */
export function ModelMenu({ rows, choice: { provider, model, effort, serviceTier }, listed, noSpeed = false, onChange, onDone }: ModelMenuProps) {
  const [query, setQuery] = useState("");
  const [lit, setLit] = useState<number | null>(null);
  const list = useId();
  /** Enter came before the models did. */
  const early = useRef(false);

  const found = searchModels(rows, query);
  const now = modelOf(provider, model, listed);
  const isNow = (row: ModelRow) => row.provider === provider && row.model.id === now?.id;
  const at = Math.min(lit ?? (query ? 0 : Math.max(0, found.findIndex(isNow))), found.length - 1);
  const hard = effortOf(provider, now, effort);

  const speeds = noSpeed ? [] : speedsOf(now);
  const speed = speeds.some(({ id }) => id === serviceTier) ? serviceTier : "default";
  const other = speeds.find(({ id }) => id !== "default");

  const pick = (row: ModelRow | undefined) => row && !isNow(row) && onChange((choice) => withModel(choice, row.provider, row.model));
  const enter = () => {
    early.current = found.length === 0;
    if (early.current) return;
    pick(found[at]);
    onDone();
  };
  const arrive = useEffectEvent(() => early.current && enter());
  const some = found.length > 0;
  useEffect(() => {
    if (some) arrive();
  }, [some]);
  const press = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (by && found.length) {
      const next = (at + by + found.length) % found.length;
      setLit(next);
      document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") enter();
    else return;
    event.preventDefault();
  };

  return (
    <>
      <label data-find className={FIND}>
        <Icon name="search" size={15} />
        <input
          autoFocus={!matches(PHONE)}
          role="combobox"
          aria-label="Search models"
          aria-expanded
          aria-controls={list}
          aria-activedescendant={found.length ? `${list}-${at}` : undefined}
          placeholder="Search models"
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setLit(null);
            early.current = false;
            setQuery(event.target.value);
          }}
          onKeyDown={press}
          className="min-w-0 flex-1 text-t1 outline-none placeholder:text-t3"
        />
        <Clear />
      </label>
      <div id={list} ref={(rows) => rows?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "center" })} role="listbox" aria-label="Models" data-fade className="relative flex h-[186px] flex-none flex-col gap-px overflow-y-auto p-1 [scrollbar-width:none]">
        <Glide />
        {found.map((row, place) => (
          <div
            key={`${row.provider} ${row.model.id}`}
            id={`${list}-${place}`}
            role="option"
            aria-selected={isNow(row)}
            title={`${providerName(row.provider)} ${row.model.label}`}
            data-fill="one"
            data-highlighted={place === at ? "" : undefined}
            className={ITEM}
            // The keys stay in the search.
            onMouseDown={(event) => event.preventDefault()}
            onPointerMove={(event) => byMouse(event) && (event.movementX || event.movementY) && setLit(place)}
            onClick={() => pick(row)}
          >
            <Lead>
              <Mark provider={row.provider} />
            </Lead>
            <span className="min-w-0 flex-1 truncate">{row.model.label}</span>
          </div>
        ))}
        {found.length === 0 && <p className="px-2 py-4 text-center text-t3">No model is called that</p>}
      </div>
      <div className="grid flex-none gap-3 px-3 pt-2.5 pb-3 shadow-[0_-1px_var(--line)]">
        <Dial
          label="Effort"
          none="Fixed"
          value={hard}
          steps={hard ? (now?.efforts ?? []).map((id) => ({ id, label: EFFORTS[id] })) : []}
          onChange={(next) => onChange((choice) => ({ ...choice, effort: next }))}
        />
        {speeds.length > 2 && <Dial label="Speed" none="Standard" value={speed} steps={speeds} onChange={(next) => onChange((choice) => atSpeed(choice, next))} />}
        {speeds.length === 2 && other && (
          <div className="flex items-center justify-between leading-5 text-t2">
            {other.label}
            <Switch label={other.label} on={speed === other.id} onChange={(on) => onChange((choice) => atSpeed(choice, on ? other.id : "default"))} />
          </div>
        )}
      </div>
    </>
  );
}
