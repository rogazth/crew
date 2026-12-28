import { Button } from "../../kit/Button";
import { PopCard } from "../../kit/PopCard";
import { useMedia } from "../../kit/useMedia";
import { isSameFace } from "../../lib/botFace";
import { CHOICES } from "../../lib/faceChoices";
import { PHONE } from "../../lib/media";
import { useDrawnFace } from "../../state/drawnFace";
import type { FaceEdit } from "./edit";
import { FaceOptions } from "./FaceOptions";
import { CARD, DRAWER, inCard, inDrawer } from "./fits";

/** All a face can be, at once, in a card beside it. On a phone, where that covers it, it has the face too. What it has is drawn before it opens, as
 *  far as there is time: they are never seen to come one by one. */
export function FaceCard({ face, was, big, onChange }: FaceEdit) {
  const phone = useMedia(PHONE);
  const drawn = useDrawnFace(face, phone ? inDrawer : inCard);
  const fits = phone ? DRAWER : CARD;
  const reset = (
    <Button small look="quiet" className="-mr-2.5" disabled={isSameFace(face, was)} onClick={() => onChange(was)}>
      Reset
    </Button>
  );
  return (
    <PopCard label="Face" side="right" className="w-86 overflow-y-auto [scrollbar-width:none]">
      {phone ? (
        // In the drawer's own head, which has its title.
        <div className="sticky top-2.75 z-4 -mt-10.25 flex h-10.25 flex-none items-start justify-end px-4">{reset}</div>
      ) : (
        <div className="flex h-10 flex-none items-center justify-between px-4 pt-1">
          <h2 className="font-medium text-t1">Face</h2>
          {reset}
        </div>
      )}
      <div className={phone ? "grid gap-5 px-4 pt-3 pb-4" : "grid gap-3 px-4 pb-3"}>
        {phone && <div className="flex justify-center pb-2">{big(104)}</div>}
        {CHOICES.map(({ id, label }) => (
          <section key={id} className={`grid gap-1 transition-opacity duration-180 ${drawn ? "" : "opacity-0"}`}>
            <h3 aria-hidden className="text-label text-t3">
              {label}
            </h3>
            <FaceOptions of={id} face={face} drawn={drawn ?? face} fit={fits[id]} onChange={onChange} />
          </section>
        ))}
      </div>
    </PopCard>
  );
}
