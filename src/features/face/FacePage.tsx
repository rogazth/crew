import { useState } from "react";
import { Button } from "../../kit/Button";
import { DialogTitle } from "../../kit/Dialog";
import { IconButton } from "../../kit/IconButton";
import { Segmented } from "../../kit/Segmented";
import { useLanding } from "../../kit/useLanding";
import { isSameFace } from "../../lib/botFace";
import { CHOICES, type Choice } from "../../lib/faceChoices";
import { useDrawnFace } from "../../state/drawnFace";
import type { FaceEdit } from "./edit";
import { FaceOptions } from "./FaceOptions";
import { inPage, PAGE } from "./fits";

/** The head of the dialog while its page is a face. */
export function FaceHead({ face, was, onChange, onBack }: FaceEdit & { onBack: () => void }) {
  const back = useLanding<HTMLButtonElement>(true);
  return (
    <div className="flex h-7 items-center gap-1">
      <IconButton ref={back} data-first icon="back" label="Back" className="-ml-[8.8px]" onClick={onBack} />
      <div className="min-w-0 flex-1">
        <DialogTitle>Face</DialogTitle>
      </div>
      <Button small look="quiet" disabled={isSameFace(face, was)} onClick={() => onChange(was)}>
        Reset
      </Button>
    </div>
  );
}

/** What a face can be, one part at a time, with it large over them. Whatever the part, it is as high. */
export function FacePage({ face, big, onChange }: FaceEdit) {
  const [part, setPart] = useState<Choice>("shape");
  const drawn = useDrawnFace(face, inPage);
  return (
    <div className="min-h-0 overflow-y-auto px-5 pb-5 [scrollbar-width:none]">
      <div className="flex justify-center pt-4 pb-6">{big(136)}</div>
      <Segmented label="Part" options={CHOICES} value={part} onChange={setPart} />
      <div className={`grid h-70 content-center pt-4 transition-opacity duration-180 ${drawn ? "" : "opacity-0"}`}>
        <FaceOptions key={part} of={part} face={face} drawn={drawn ?? face} fit={PAGE[part]} onChange={onChange} />
      </div>
    </div>
  );
}
