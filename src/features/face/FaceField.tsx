import { Popover } from "@base-ui/react/popover";
import type { ReactNode } from "react";
import { Icon } from "../../kit/Icon";
import { useComes } from "../../kit/useComes";
import { useLanding } from "../../kit/useLanding";
import type { FaceEdit } from "./edit";
import { FaceCard } from "./FaceCard";
import { useEditor } from "./whichEditor.pretend";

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

/** A bot's face, large and awake, which opens what it is made of, and its name beside it. */
export function FaceField({ edit, open, disabled, lands, onOpen, children }: FaceFieldProps) {
  const editor = useEditor();
  const card = useComes(open && !disabled && editor === "a");
  const trigger = useLanding<HTMLButtonElement>(lands && !card);
  return (
    <div className="flex items-center gap-5">
      <Popover.Root open={card} onOpenChange={onOpen}>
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
