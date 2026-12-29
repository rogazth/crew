import type { ReactNode } from "react";
import { Icon } from "../../kit/Icon";
import { useLanding } from "../../kit/useLanding";
import { useDrawnFace } from "../../state/drawnFace";
import type { FaceEdit } from "./edit";
import { inPage } from "./fits";

type FaceFieldProps = {
  edit: FaceEdit;
  disabled: boolean;
  /** Its page was just come back from. */
  lands: boolean;
  onOpen: (open: boolean) => void;
  /** Its name, beside it. */
  children: ReactNode;
};

/** A bot's face, large and awake, which opens the page it is made on, and its name beside it. */
export function FaceField({ edit, disabled, lands, onOpen, children }: FaceFieldProps) {
  // For the page to have it all as it comes.
  useDrawnFace(edit.face, inPage);
  const trigger = useLanding<HTMLButtonElement>(lands);
  return (
    <div className="flex items-center gap-5">
      <button type="button" ref={trigger} aria-label="Edit face" disabled={disabled} onClick={() => onOpen(true)} className="group/face relative flex-none rounded-r3 outline-none focus-visible:shadow-[var(--focusring)]">
        {edit.big(92)}
        <span className="absolute -right-1 -bottom-1 grid size-7 place-items-center rounded-full bg-card text-quiet shadow-lift transition-colors duration-120 group-hover/face:text-t1 group-disabled/face:hidden">
          <Icon name="edit" size={14} />
        </span>
      </button>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
