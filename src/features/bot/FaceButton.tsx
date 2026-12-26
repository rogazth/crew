import { Popover } from "@base-ui/react/popover";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useState } from "react";
import { Button } from "../../kit/Button";
import { PopCard } from "../../kit/PopCard";
import { dealSeeds } from "../../lib/botAvatar";
import { OwnFace, SeedFace } from "../../state/BotFace";
import { giveFace, useFaceOf } from "../../state/faces";

const MANY = 12;

/** Its face, awake while it is looked at. A press shows others it could have. */
export function FaceButton({ sessionId }: { sessionId: string }) {
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label="Change its face"
        title="Change its face"
        onPointerEnter={() => setOver(true)}
        onPointerLeave={() => setOver(false)}
        className="-my-3 -mr-4 -ml-1.5 flex-none self-start rounded-[24px] transition-colors duration-120 hover:bg-hover aria-expanded:bg-hover"
      >
        <OwnFace sessionId={sessionId} size={100} looked={over || open} />
      </Popover.Trigger>
      <PopCard label="Faces">
        <Faces sessionId={sessionId} />
      </PopCard>
    </Popover.Root>
  );
}

function Faces({ sessionId }: { sessionId: string }) {
  const { seed = sessionId, style } = useFaceOf(sessionId);
  // The one it has is among them, and stays where it is.
  const [hand, setHand] = useState(() => [seed, ...dealSeeds(MANY - 1)]);
  // They are all drawn in the style of everyone's: one of another is none of them.
  const now = style ? null : seed;
  const others = () => {
    const fresh = dealSeeds(MANY);
    setHand(hand.map((held, at) => (held === now ? held : fresh[at]!)));
  };
  return (
    <div className="flex flex-col gap-1 p-1">
      <RadioGroup aria-label="Face" value={now} onValueChange={(next) => giveFace(sessionId, { seed: next as string })} className="grid grid-cols-4 gap-1">
        {hand.map((one, at) => (
          <Radio.Root
            key={one}
            value={one}
            aria-label={`Face ${at + 1}`}
            className="grid size-12 place-items-center rounded-r2 transition-[background-color,box-shadow] duration-120 outline-none not-data-checked:hover:bg-hover focus-visible:shadow-[var(--focusring)] data-checked:bg-on"
          >
            <SeedFace seed={one} size={34} />
          </Radio.Root>
        ))}
      </RadioGroup>
      <Button small look="quiet" icon="shuffle" onClick={others}>
        Other faces
      </Button>
    </div>
  );
}
