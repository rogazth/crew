import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { Face } from "../../lib/botFace";
import { CHOICES, has, OPTIONS, type Choice } from "../../lib/faceChoices";
import { SeedFace } from "../../state/BotFace";

type FaceOptionsProps = {
  of: Choice;
  face: Face;
  /** How large each is drawn. */
  size: number;
  /** How many go in a line, and how large the place of each is. */
  className: string;
  tile: string;
  onChange: (face: Face) => void;
};

/** What one part of a face can be, each drawn on the face there is: by a press or the arrows. A colour is only that. */
export function FaceOptions({ of, face, size, className, tile, onChange }: FaceOptionsProps) {
  const options = OPTIONS[of];
  const label = CHOICES.find(({ id }) => id === of)!.label;
  return (
    <RadioGroup
      aria-label={label}
      value={options.find((option) => has(face, option))?.name ?? null}
      onValueChange={(next) => onChange({ ...face, ...options.find(({ name }) => name === next)!.change })}
      className={`grid justify-items-center ${className}`}
    >
      {options.map(({ name, change }) => (
        <Radio.Root
          key={name}
          value={name}
          aria-label={name}
          className={`group/option grid place-items-center rounded-r2 transition-[background-color,box-shadow] duration-120 outline-none focus-visible:shadow-[var(--focusring)] ${of === "color" ? "" : "not-data-checked:hover:bg-hover data-checked:bg-on"} ${tile}`}
        >
          <span className="transition-transform duration-180 ease-out group-hover/option:scale-110">
            {of === "color" ? (
              <span
                style={{ background: change.body, width: size, height: size }}
                className="block rounded-full outline-2 outline-offset-2 outline-transparent transition-[outline-color] duration-120 group-data-checked/option:outline-t3"
              />
            ) : (
              <SeedFace face={{ ...face, ...change }} size={size} />
            )}
          </span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
