import { Popover } from "@base-ui/react/popover";
import type { RefObject } from "react";
import { Glide } from "../../kit/Glide";
import { Icon } from "../../kit/Icon";
import { ITEM, POPUP } from "../../kit/popup";
import { SiteIcon } from "../../kit/SiteIcon";
import { siteName } from "../../lib/browser/url";
import { useIcon } from "../../state/browserIcons";
import { usePages } from "../../state/browserPages";
import { rowId, type Choice } from "./suggestions";

type Props = {
  id: string;
  anchor: RefObject<HTMLElement | null>;
  rows: Choice[];
  lit: number | null;
  onLight: (at: number | null) => void;
  onPick: (row: Choice) => void;
};

/** Where what is typed may be going, under the field, which keeps the keys. */
export function Suggestions({ id, anchor, rows, lit, onLight, onPick }: Props) {
  return (
    <Popover.Root open={rows.length > 0}>
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} align="start" sideOffset={6} collisionPadding={8} collisionAvoidance={{ align: "shift" }} className="no-drag z-40">
          <Popover.Popup initialFocus={false} finalFocus={false} className={`${POPUP} w-[max(var(--anchor-width),280px)] max-w-(--available-width)`}>
            <div id={id} role="listbox" aria-label="Suggestions" className="relative" onMouseLeave={() => onLight(null)}>
              <Glide />
              {rows.map((row, at) => (
                <div
                  key={`${row.tab ?? ""} ${row.url}`}
                  id={rowId(id, at)}
                  role="option"
                  aria-selected={at === lit}
                  data-highlighted={at === lit || undefined}
                  className={ITEM}
                  onMouseDown={(event) => event.preventDefault()}
                  // Rows that come under a pointer that is still are not pointed at.
                  onMouseMove={({ movementX, movementY }) => (movementX || movementY) && onLight(at)}
                  onClick={() => onPick(row)}
                >
                  <span className="grid w-5 flex-none place-items-center text-t3">{row.tab ? <TabIcon id={row.tab} /> : <Icon name="history" size={15} />}</span>
                  <span className="min-w-0 truncate">{row.title.trim() ? row.label : siteName(row.url)}</span>
                  <span className="min-w-0 flex-1 shrink-[3] truncate text-t3">{row.title.trim() ? siteName(row.url) : pathOf(row.url)}</span>
                  {row.tab && <span className="flex-none text-small text-t3">Open tab</span>}
                </div>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const pathOf = (url: string) => (URL.canParse(url) ? new URL(url).pathname.replace(/^\/$/, "") : "");

function TabIcon({ id }: { id: string }) {
  const url = usePages((pages) => pages[id]?.url);
  return <SiteIcon icon={useIcon(usePages((pages) => pages[id]?.icons), url)} />;
}
