import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ReactNode } from "react";
import { IconButton } from "../../kit/IconButton";
import { writeFace, type Face } from "../../lib/botFace";
import { BigFace, SeedFace } from "../../state/BotFace";

type FacePickerProps = {
  face: Face;
  /** It drawn large, for a bot that there is. */
  big?: ReactNode;
  /** Those it could have. */
  hand: readonly Face[];
  disabled: boolean;
  onPick: (face: Face) => void;
  onDeal: () => void;
  /** Its name, over the other faces. */
  children: ReactNode;
};

/** A bot's face, large and awake, and beside it its name, and the faces it could have, by a press or the arrows. */
export function FacePicker({ face, big, hand, disabled, onPick, onDeal, children }: FacePickerProps) {
  return (
    <div className="flex items-center gap-5">
      <span key={writeFace(face)} className="flex-none transition-[opacity,scale] duration-240 ease-out starting:scale-90 starting:opacity-0">
        {big ?? <BigFace face={face} size={92} />}
      </span>
      <div className="relative grid min-w-0 flex-1 gap-3">
        {children}
        <div className="-ml-1 flex flex-wrap items-center gap-1">
          <RadioGroup aria-label="Face" value={writeFace(face)} disabled={disabled} onValueChange={(next) => onPick(hand.find((held) => writeFace(held) === next)!)} className="contents">
            {hand.map((held, at) => (
              <Radio.Root
                key={writeFace(held)}
                value={writeFace(held)}
                aria-label={`Face ${at + 1}`}
                className="group/face grid size-9 place-items-center rounded-r2 transition-[background-color,box-shadow] duration-120 outline-none not-data-checked:hover:bg-hover focus-visible:shadow-[var(--focusring)] data-checked:bg-on"
              >
                <span className="transition-transform duration-180 ease-out group-hover/face:scale-110">
                  <SeedFace face={held} size={26} />
                </span>
              </Radio.Root>
            ))}
          </RadioGroup>
          <IconButton icon="shuffle" label="Other faces" className="size-9" disabled={disabled} onClick={onDeal} />
        </div>
      </div>
    </div>
  );
}
