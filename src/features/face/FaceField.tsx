import { Popover } from "@base-ui/react/popover";
import type { ReactNode } from "react";
import { Icon } from "../../kit/Icon";
import { isInCorner } from "../../kit/inCorner";
import { useComes } from "../../kit/useComes";
import { useLanding } from "../../kit/useLanding";
import { useDrawnFace } from "../../state/drawnFace";
import type { FaceEdit } from "./edit";
import { FaceCard } from "./FaceCard";
import { inPage } from "./fits";
import { useEditor } from "./whichEditor";

type FaceFieldProps = {
  edit: FaceEdit;
  /** It is being made. */
  open: boolean;
  disabled: boolean;
  /** Its page was just come back from. */
  lands: boolean;
  onOpen: (open: boolean) => void;
  /** Its name, beside it. */
  children: ReactNode;
};

const nothing = () => [];

/** A bot's face, large and awake, which opens what it is made of, and its name beside it. */
export function FaceField({ edit, open, disabled, lands, onOpen, children }: FaceFieldProps) {
  const editor = useEditor();
  // For the page to have it all as it comes.
  useDrawnFace(edit.face, editor === "b" ? inPage : nothing);
  const card = useComes(open && !disabled && editor === "a");
  const trigger = useLanding<HTMLButtonElement>(lands && !card);
  return (
    <div className="flex items-center gap-5">
      <Popover.Root open={card} onOpenChange={(next, { event, cancel }) => (isInCorner(event) ? cancel() : onOpen(next))}>
        <Popover.Trigger ref={trigger} aria-label="Edit face" disabled={disabled} className="group/face relative flex-none rounded-r3 outline-none focus-visible:shadow-[var(--focusring)]">
          {edit.big(92)}
          <span className="absolute -right-1 -bottom-1 grid size-7 place-items-center rounded-full bg-card text-quiet shadow-lift transition-colors duration-120 group-hover/face:text-t1 group-disabled/face:hidden group-data-popup-open/face:text-t1">
            <Icon name="edit" size={14} />
          </span>
        </Popover.Trigger>
        <FaceCard {...edit} />
      </Popover.Root>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
