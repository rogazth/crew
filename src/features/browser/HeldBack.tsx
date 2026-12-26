import { Popover } from "@base-ui/react/popover";
import { IconButton } from "../../kit/IconButton";
import { PopCard } from "../../kit/PopCard";
import { siteName } from "../../lib/browser/url";
import { openHeldBack } from "../../state/browserEvents";
import { liveOf, useLive } from "../../state/browserPages";

/** The tabs a page opened by itself, in its bar while there are any: they open if the person wants them. */
export function HeldBack({ id }: { id: string }) {
  const urls = useLive((state) => liveOf(state, id).heldBack);
  if (urls.length === 0) return null;
  const label = urls.length === 1 ? "A tab was held back" : `${urls.length} tabs were held back`;
  return (
    <Popover.Root>
      <Popover.Trigger render={<IconButton icon="new-tab" label={label} />} />
      <PopCard label={label} align="end" className="w-72">
        <strong className="px-2.5 pt-1.5 pb-1 leading-5 font-medium">{label}</strong>
        <div className="flex max-h-60 flex-col overflow-y-auto [scrollbar-width:none]">
          {urls.map((url) => (
            <Popover.Close key={url} title={url} className="flex h-8 flex-none items-center gap-2 rounded-r2 px-2.5 text-left transition-colors duration-120 hover:bg-on" onClick={() => openHeldBack(id, url)}>
              <span className="flex-none truncate">{siteName(url)}</span>
              <span className="min-w-0 truncate text-t3">{new URL(url).pathname.replace(/^\/$/, "")}</span>
            </Popover.Close>
          ))}
        </div>
      </PopCard>
    </Popover.Root>
  );
}
