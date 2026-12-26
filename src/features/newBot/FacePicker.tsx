import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { IconButton } from "../../kit/IconButton";
import { BigFace, SeedFace } from "../../state/BotFace";

type FacePickerProps = {
  /** What each face is drawn from. */
  face: string;
  hand: readonly string[];
  /** Whether the others show. */
  open: boolean;
  /** Shows them, or puts them away. Null while they are always there. */
  onOpen: (() => void) | null;
  onPick: (face: string) => void;
  onDeal: () => void;
};

/** A bot's face, large and awake, and under it the ones it could have, by a press or the arrows. */
export function FacePicker({ face, hand, open, onOpen, onPick, onDeal }: FacePickerProps) {
  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        aria-label="Change its face"
        aria-expanded={open}
        aria-hidden={!onOpen}
        disabled={!onOpen}
        onClick={() => onOpen?.()}
        className="-m-2 rounded-r3 p-2 transition-colors duration-120 enabled:hover:bg-hover"
      >
        <BigFace seed={face} size={88} />
      </button>
      {/* Put away, they go where they are while what is under them takes their place. */}
      <div inert={!open} data-open={open || undefined} className="mt-4 flex h-9 items-center gap-1 transition-opacity duration-120 not-data-open:mt-0 not-data-open:h-0 not-data-open:opacity-0">
        <RadioGroup aria-label="Face" value={face} onValueChange={(next) => onPick(next as string)} className="flex gap-1">
          {hand.map((seed, at) => (
            <Radio.Root
              key={seed}
              value={seed}
              aria-label={`Face ${at + 1}`}
              className="grid size-9 place-items-center rounded-r2 transition-[background-color,box-shadow] duration-120 outline-none not-data-checked:hover:bg-hover focus-visible:shadow-[var(--focusring)] data-checked:bg-on"
            >
              <SeedFace seed={seed} size={26} />
            </Radio.Root>
          ))}
        </RadioGroup>
        <IconButton icon="shuffle" label="Other faces" className="size-9" onClick={onDeal} />
      </div>
    </div>
  );
}
