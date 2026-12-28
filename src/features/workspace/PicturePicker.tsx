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
  /** What draws the pictures to pick from. */
  words: string;
  /** The one it has; null for its initials. */
  url: string | null;
  /** Those its own folders have. */
  found?: readonly IconFile[];
  disabled?: boolean;
  onPick: (pick: Pick) => void;
  /** An image of the person's own. */
  onChoose: () => void;
  /** Its name, over the ones it could have, where it is made: the picture is then as high as both. */
  children?: ReactNode;
};

/** A workspace's picture, large, and beside it the ones it could have: those its name draws, its initials, or an image. */
export function PicturePicker({ name, words, url, found = [], disabled = false, onPick, onChoose, children }: PicturePickerProps) {
  const [deal, setDeal] = useState(0);
  const hand = handOf(words, deal);
  const now = url === null ? "initials" : (hand.find((one) => drawnPicture(one) === url) ?? found.find(({ image }) => image === url)?.path ?? "");
  const pick = (value: string) => {
    if (value === "initials") onPick(value);
    else onPick(found.some(({ path }) => path === value) ? { path: value } : { words: value });
  };
  return (
    <div className="flex items-center gap-5">
      <Shown url={url} letters={initials(name)} size={children ? 92 : 72} />
      <div className="grid min-w-0 flex-1 gap-3">
        {children}
        <div className="-ml-1 flex flex-wrap items-center gap-1">
          <RadioGroup aria-label="Picture" value={now} disabled={disabled} onValueChange={(value) => pick(value as string)} className="contents">
            {found.map(({ path, image }) => (
              <Choice key={path} value={path} label={path}>
                <Tile size={26} image={image} />
              </Choice>
            ))}
            {hand.map((one, at) => (
              // On a phone they are all in one line with one less.
              <Choice key={at} value={one} label={`Picture ${at + 1}`} className={at === hand.length - 1 && one !== now ? "in-data-phone:hidden" : ""}>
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
    </div>
  );
}

/** The one it has. Another comes over it, so there is no moment without one. */
function Shown({ url, letters, size }: { url: string | null; letters: string; size: number }) {
  const [held, setHeld] = useState({ now: url, was: url });
  if (held.now !== url) setHeld({ now: url, was: held.now });
  const draw = (image: string | null) => (
    <Tile raised fill size={size} image={image}>
      {letters}
    </Tile>
  );
  return (
    <span className="grid flex-none *:[grid-area:1/1]">
      <span>{draw(held.was)}</span>
      <span key={url ?? "initials"} className="transition-opacity duration-240 ease-out starting:opacity-0">
        {draw(url)}
      </span>
    </span>
  );
}

function Choice({ value, label, className = "", children }: { value: string; label: string; className?: string; children: ReactNode }) {
  return (
    <Radio.Root
      value={value}
      aria-label={label}
      data-tip={label.startsWith("Picture ") ? undefined : label}
      className={`group/pick grid size-9 place-items-center rounded-r2 transition-[background-color,box-shadow] duration-120 outline-none not-data-checked:hover:bg-hover focus-visible:shadow-[var(--focusring)] data-checked:bg-on ${className}`}
    >
      <span className="transition-transform duration-180 ease-out group-hover/pick:scale-108">{children}</span>
    </Radio.Root>
  );
}
