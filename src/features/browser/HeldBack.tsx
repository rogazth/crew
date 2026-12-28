import { Popover } from "@base-ui/react/popover";
import { Glide } from "../../kit/Glide";
import { IconButton } from "../../kit/IconButton";
import { PopCard } from "../../kit/PopCard";
import { ITEM, LIST } from "../../kit/popup";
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
        <div className={LIST}>
          <Glide rows />
          {urls.map((url) => (
            <Popover.Close key={url} title={url} data-row className={ITEM} onClick={() => openHeldBack(id, url)}>
              <span className="flex-none truncate">{siteName(url)}</span>
              <span className="min-w-0 truncate text-t3">{new URL(url).pathname.replace(/^\/$/, "")}</span>
            </Popover.Close>
          ))}
        </div>
      </PopCard>
    </Popover.Root>
  );
}
