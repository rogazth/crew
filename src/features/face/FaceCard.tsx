import { Button } from "../../kit/Button";
import { PopCard } from "../../kit/PopCard";
import { useMedia } from "../../kit/useMedia";
import { isSameFace } from "../../lib/botFace";
import { CHOICES } from "../../lib/faceChoices";
import { PHONE } from "../../lib/media";
import type { FaceEdit } from "./edit";
import { EditorPreview } from "./EditorPreview";
import { FaceOptions } from "./FaceOptions";

/** All a face can be, at once, in a card beside it. On a phone, where that covers it, it has the face too. */
export function FaceCard({ face, was, big, onChange }: FaceEdit) {
  const phone = useMedia(PHONE);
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
        <div className="flex h-9 flex-none items-center justify-between px-3">
          <h2 className="font-medium text-t1">Face</h2>
          {reset}
        </div>
      )}
      <div className={phone ? "grid gap-5 px-2 pt-3 pb-4" : "grid gap-3 px-2 pb-2"}>
        {phone && <div className="flex justify-center pb-2">{big(104)}</div>}
        {CHOICES.map(({ id, label }) => (
          <section key={id} className="grid gap-1">
            <h3 aria-hidden className="px-1 text-label text-t3">
              {label}
            </h3>
            <FaceOptions of={id} face={face} size={sizeOf(id === "color", phone)} className="grid-cols-7" tile={phone ? "h-11 w-full" : id === "color" ? "h-8 w-10" : "size-10"} onChange={onChange} />
          </section>
        ))}
        <EditorPreview />
      </div>
    </PopCard>
  );
}

const sizeOf = (color: boolean, phone: boolean) => (color ? (phone ? 28 : 20) : phone ? 32 : 28);
