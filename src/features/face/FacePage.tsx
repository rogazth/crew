import { useState } from "react";
import { Button } from "../../kit/Button";
import { DialogTitle } from "../../kit/Dialog";
import { IconButton } from "../../kit/IconButton";
import { Segmented } from "../../kit/Segmented";
import { useLanding } from "../../kit/useLanding";
import { isSameFace } from "../../lib/botFace";
import { CHOICES, type Choice } from "../../lib/faceChoices";
import type { FaceEdit } from "./edit";
import { EditorPreview } from "./EditorPreview";
import { FaceOptions } from "./FaceOptions";

/** The head of the dialog while its page is a face. */
export function FaceHead({ face, was, onChange, onBack }: FaceEdit & { onBack: () => void }) {
  const back = useLanding<HTMLButtonElement>(true);
  return (
    <div className="flex h-7 items-center gap-1">
      <IconButton ref={back} data-first icon="back" label="Back" className="-ml-1.5" onClick={onBack} />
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
  const color = part === "color";
  return (
    <div className="min-h-0 overflow-y-auto px-5 pb-3 [scrollbar-width:none]">
      <div className="flex justify-center pt-4 pb-6">{big(120)}</div>
      <Segmented label="Part" options={CHOICES} value={part} onChange={setPart} />
      <div className="h-54 pt-3">
        <FaceOptions key={part} of={part} face={face} size={color ? 32 : 48} className={color ? "grid-cols-7" : "grid-cols-5"} tile="size-16" onChange={onChange} />
      </div>
      <EditorPreview />
    </div>
  );
}
