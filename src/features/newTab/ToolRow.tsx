import { Button } from "../../kit/Button";
import { Thing } from "../../kit/Thing";
import { useMedia } from "../../kit/useMedia";
import { PHONE } from "../../lib/media";
import type { TabSide } from "../../state/tabs";
import { TOOLS } from "./tools";

/** What else a tab can be, under the composer of a new one. */
export function ToolRow({ workspaceId, side }: { workspaceId: string; side: TabSide }) {
  const phone = useMedia(PHONE);
  return (
    // As far under the composer as the design's, which is closer than a card.
    <div role="toolbar" aria-label={phone ? "Open" : "Open a tab"} className="-mt-2 mb-4 flex justify-center gap-2">
      {TOOLS.filter(({ onPhone }) => onPhone || !phone).map(({ name, picture, open }) => (
        <Button key={name} look="quiet" data-stop onClick={() => open(workspaceId, side)} className="font-normal">
          <Thing name={picture} size={17} />
          {name}
        </Button>
      ))}
    </div>
  );
}
