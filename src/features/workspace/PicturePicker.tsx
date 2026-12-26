import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useState, type ReactNode } from "react";
import { IconButton } from "../../kit/IconButton";
import { initials } from "../../kit/initials";
import { Tile } from "../../kit/Tile";
import { drawnPicture, handOf } from "../../lib/drawnPicture";
import type { IconFile } from "../../lib/protocol";

/** What was picked: one that words draw, one of those `found`, or its initials. */
export type Pick = { words: string } | { path: string } | "initials";

type PicturePickerProps = {
  name: string;
  /** What draws the pictures to pick from; none while there is no name. */
  words: string;
  /** The one it has; null for its initials. */
  url: string | null;
  /** Those its own folders have. */
  found?: readonly IconFile[];
  disabled?: boolean;
  /** Beside each other, where the page starts at its left. */
  row?: boolean;
  onPick: (pick: Pick) => void;
  /** An image of the person's own. */
  onChoose: () => void;
};

/** A workspace's picture, large, and beside it or under it the ones it could have: those its name draws, its initials, or an image. */
export function PicturePicker({ name, words, url, found = [], disabled = false, row = false, onPick, onChoose }: PicturePickerProps) {
  const [deal, setDeal] = useState(0);
  const hand = handOf(words, deal);
  const now = url === null ? "initials" : (hand.find((one) => drawnPicture(one) === url) ?? found.find(({ image }) => image === url)?.path ?? "");
  const pick = (value: string) => {
    if (value === "initials") onPick(value);
    else onPick(found.some(({ path }) => path === value) ? { path: value } : { words: value });
  };
  const shown = words !== "" || url !== null;
  return (
    <div className={`flex items-center transition-opacity duration-200 ease-out ${row ? "gap-5" : "flex-col gap-4"} ${shown ? "" : "invisible opacity-0"}`}>
      <span className="making-picture grid flex-none">
        <span key={url ?? "initials"}>
          <Tile raised fill size={row ? 72 : 88} image={url}>
            {initials(name)}
          </Tile>
        </span>
      </span>
      <div className="flex flex-wrap items-center gap-1">
        <RadioGroup aria-label="Picture" value={now} disabled={disabled} onValueChange={(value) => pick(value as string)} className="flex flex-wrap gap-1">
          {found.map(({ path, image }) => (
            <Choice key={path} value={path} label={path}>
              <Tile size={26} image={image} />
            </Choice>
          ))}
          {hand.map((one, at) => (
            <Choice key={at} value={one} label={`Picture ${at + 1}`}>
              <Tile size={26} fill image={drawnPicture(one)} />
            </Choice>
          ))}
          <Choice value="initials" label="Initials">
            <Tile size={26}>{initials(name)}</Tile>
          </Choice>
        </RadioGroup>
        <IconButton icon="shuffle" label="Other pictures" className="size-9" disabled={disabled} onClick={() => setDeal(deal + 1)} />
        <IconButton icon="image" label="Choose an image" className="size-9" disabled={disabled} onClick={onChoose} />
      </div>
    </div>
  );
}

function Choice({ value, label, children }: { value: string; label: string; children: ReactNode }) {
  return (
    <Radio.Root
      value={value}
      aria-label={label}
      title={label.startsWith("Picture ") ? undefined : label}
      className="grid size-9 place-items-center rounded-r2 transition-[background-color,box-shadow] duration-120 outline-none not-data-checked:hover:bg-hover focus-visible:shadow-[var(--focusring)] data-checked:bg-on"
    >
      {children}
    </Radio.Root>
  );
}
