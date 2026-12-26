import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import { useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../../kit/Icon";
import { IconButton } from "../../kit/IconButton";
import { MenuItem, MenuLine, MenuPopup } from "../../kit/Menu";
import { ITEM } from "../../kit/popup";
import { ZOOM_STEPS, zoomLabel } from "../../lib/browser/zoom";
import { openUrl } from "../../lib/host";
import type { CookieSource } from "../../lib/protocol";
import { controlsOf, useAddress, whereIs } from "../../state/browserControls";
import { liveOf, openBrowser, useLive, usePages } from "../../state/browserPages";
import { useDriven } from "../../state/browserHolds";
import { sourcesHere } from "../../state/browserSources";
import { openHistory } from "../../state/visits";
import { ClearCard } from "./ClearCard";
import { ImportCard } from "./ImportCard";

/** The ⋯ of a page: what is done with it now and then. Two of its lines open a card in the same place. While an agent has the page, what would change it waits. */
export function More({ id, workspaceId }: { id: string; workspaceId: string }) {
  const [card, setCard] = useState<"clear" | "import" | null>(null);
  /** The browsers of this computer to bring sign-ins from: looked for as the menu opens, and none of them is read. */
  const [sources, setSources] = useState<CookieSource[]>([]);
  const button = useRef<HTMLButtonElement>(null);
  const address = useAddress(id);
  const envId = usePages((pages) => pages[id]?.envId);
  const page = () => controlsOf(id);
  const none = !address;
  const kept = useDriven(id) || none;
  return (
    <>
      <Menu.Root modal={false} onOpenChange={(open) => open && void sourcesHere().then(setSources)}>
        <Menu.Trigger ref={button} render={<IconButton icon="more" label="More" />} />
        <MenuPopup align="end">
          <MenuItem icon="private" onClick={() => void openBrowser(workspaceId, { side: whereIs(id)?.side, envId, private: true })}>
            New private tab
          </MenuItem>
          <MenuLine />
          <MenuItem icon="search" disabled={kept} onClick={() => page()?.find()}>
            Find in page
          </MenuItem>
          <Zoom id={id} disabled={kept} />
          <MenuItem icon="print" disabled={kept} onClick={() => page()?.print()}>
            Print
          </MenuItem>
          <MenuItem icon="code" disabled={kept} onClick={() => page()?.devtools()}>
            Developer tools
          </MenuItem>
          <MenuLine />
          <MenuItem icon="copy" disabled={none} onClick={() => void navigator.clipboard.writeText(address)}>
            Copy address
          </MenuItem>
          <MenuItem icon="external" disabled={none} onClick={() => void openUrl(address)}>
            Open in the default browser
          </MenuItem>
          <MenuLine />
          <MenuItem icon="history" onClick={() => openHistory(workspaceId, whereIs(id)?.side)}>
            History
          </MenuItem>
          {sources.length > 0 && (
            <MenuItem icon="cookies" onClick={() => setCard("import")}>
              Import from another browser
            </MenuItem>
          )}
          <MenuItem icon="delete" onClick={() => setCard("clear")}>
            Clear browsing data
          </MenuItem>
        </MenuPopup>
      </Menu.Root>
      <Popover.Root open={card !== null} onOpenChange={(open) => open || setCard(null)}>
        {card === "import" && <ImportCard id={id} sources={sources} anchor={button} onDone={() => setCard(null)} />}
        {card === "clear" && <ClearCard anchor={button} onDone={() => setCard(null)} />}
      </Popover.Root>
    </>
  );
}

/** One line of the menu with its own buttons: they leave it open. */
function Line({ icon, name, children }: { icon: IconName; name: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={name} className={`${ITEM} pr-1`}>
      <span className="grid w-(--lead,20px) flex-none place-items-center text-t3">
        <Icon name={icon} size={15} />
      </span>
      <span className="flex-1">{name}</span>
      <span className="ml-4 flex items-center">{children}</span>
    </div>
  );
}

function Zoom({ id, disabled }: { id: string; disabled: boolean }) {
  const zoom = useLive((state) => liveOf(state, id).zoom);
  const by = (step: -1 | 0 | 1) => controlsOf(id)?.zoom(step);
  return (
    <Line icon="zoom" name="Zoom">
      <LineItem label="Smaller" disabled={disabled || zoom <= ZOOM_STEPS[0]} onClick={() => by(-1)}>
        <Icon name="minus" size={14} />
      </LineItem>
      <LineItem label="Actual size" disabled={disabled || zoom === 1} className="w-12" onClick={() => by(0)}>
        <span className="tabular-nums">{zoomLabel(zoom)}</span>
      </LineItem>
      <LineItem label="Larger" disabled={disabled || zoom >= ZOOM_STEPS.at(-1)!} onClick={() => by(1)}>
        <Icon name="plus" size={14} />
      </LineItem>
    </Line>
  );
}

type LineItemProps = { label: string; disabled: boolean; className?: string; onClick: () => void; children: ReactNode };

function LineItem({ label, disabled, className = "w-7", onClick, children }: LineItemProps) {
  return (
    <Menu.Item
      closeOnClick={false}
      disabled={disabled}
      aria-label={label}
      onClick={onClick}
      className={`grid h-7 place-items-center rounded-r1 outline-none data-disabled:text-t3 data-highlighted:bg-on ${className}`}
    >
      {children}
    </Menu.Item>
  );
}
