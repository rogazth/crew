import { Menu } from "@base-ui/react/menu";
import type { KeyboardEvent } from "react";
import { ORDERS, SORTS, type Order, type Sort } from "../lib/library";
import { SearchField } from "./Field";
import type { FileView } from "./FileTile";
import { Filters } from "./Filters";
import { Icon } from "./Icon";
import { MenuPick, MenuPopup } from "./Menu";
import { ViewSwitch } from "./ViewSwitch";

type FileToolsProps = {
  /** The kinds there are. Undefined until it is known: their place is kept. */
  sorts: readonly Sort[] | undefined;
  sort: Sort;
  onSort: (sort: Sort) => void;
  order: Order;
  /** Null when they can't be put in another. */
  onOrder: ((order: Order) => void) | null;
  view: FileView;
  onView: (view: FileView) => void;
  query: string;
  onQuery: (query: string) => void;
};

/** What finds one file among many, in one row: its kind, and at the end their order, how they are laid out and what they are called. */
export function FileTools({ sorts, sort, onSort, order, onOrder, view, onView, query, onQuery }: FileToolsProps) {
  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      onQuery("");
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      event.currentTarget.closest("[role=region]")?.querySelector<HTMLElement>("[data-files] [data-cover]")?.focus();
    }
  };
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
      {(!sorts || sorts.length > 0) && (
        <div className="min-h-7 min-w-0 @max-[640px]:basis-full">
          {sorts && <Filters label="Kind" options={sorts.map((id) => ({ id, label: SORTS[id] }))} value={sort} onChange={onSort} />}
        </div>
      )}
      <div className="ml-auto flex min-w-0 items-center gap-1.5 @max-[640px]:basis-full">
        {onOrder && <OrderMenu value={order} onChange={onOrder} />}
        <ViewSwitch value={view} onChange={onView} />
        <SearchField small aria-label="Search files" placeholder="Search" className="w-43 @max-[640px]:w-auto @max-[640px]:min-w-0 @max-[640px]:flex-1!" value={query} onChange={(event) => onQuery(event.target.value)} onClear={() => onQuery("")} onKeyDown={press} />
      </div>
    </div>
  );
}

function OrderMenu({ value, onChange }: { value: Order; onChange: (order: Order) => void }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={`Order: ${ORDERS[value]}`}
        data-tip={ORDERS[value]}
        className="no-drag grid size-7 flex-none place-items-center rounded-[6px] bg-card text-t2 shadow-lift transition-colors duration-120 hover:bg-lit hover:text-t1 data-popup-open:bg-lit data-popup-open:text-t1"
      >
        <Icon name="sort" size={15} />
      </Menu.Trigger>
      <MenuPopup align="end">
        {(Object.keys(ORDERS) as Order[]).map((id) => (
          <MenuPick key={id} on={id === value} onClick={() => onChange(id)}>
            {ORDERS[id]}
          </MenuPick>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}
