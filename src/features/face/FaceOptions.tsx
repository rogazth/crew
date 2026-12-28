import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { Face } from "../../lib/botFace";
import { CHOICES, has, OPTIONS, type Choice } from "../../lib/faceChoices";
import { SeedFace } from "../../state/BotFace";
import type { Fit } from "./fits";

type FaceOptionsProps = {
  of: Choice;
  face: Face;
  /** The one they are drawn on, until all of them are on `face`. */
  drawn: Face;
  fit: Fit;
  onChange: (face: Face) => void;
};

/** What one part of a face can be, each drawn on the face there is: by a press or the arrows. A colour is only that. The first and the last of a line
 *  are on the edge of what they are in: only what lights them goes past it. */
export function FaceOptions({ of, face, drawn, fit, onChange }: FaceOptionsProps) {
  const options = OPTIONS[of];
  const label = CHOICES.find(({ id }) => id === of)!.label;
  const { size, wide, high, columns } = fit;
  return (
    <RadioGroup
      aria-label={label}
      value={options.find((option) => has(face, option))?.name ?? null}
      onValueChange={(next) => onChange({ ...face, ...options.find(({ name }) => name === next)!.change })}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, ${wide}px))`, gridAutoRows: high, marginInline: (size - wide) / 2 }}
      className="grid justify-between"
    >
      {options.map(({ name, change }) => (
        <Radio.Root
          key={name}
          value={name}
          aria-label={name}
          className={`group/option grid size-full place-items-center rounded-r2 transition-[background-color,box-shadow] duration-120 outline-none focus-visible:shadow-[var(--focusring)] ${of === "color" ? "" : "not-data-checked:hover:bg-hover data-checked:bg-on"}`}
        >
          <span className="transition-transform duration-180 ease-out group-hover/option:scale-110">
            {of === "color" ? (
              <span
                style={{ background: change.body, width: size, height: size }}
                className="block rounded-full outline-2 outline-offset-2 outline-transparent transition-[outline-color] duration-120 group-data-checked/option:outline-t3"
              />
            ) : (
              <SeedFace face={{ ...drawn, ...change }} size={size} />
            )}
          </span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
