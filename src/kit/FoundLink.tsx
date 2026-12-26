import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { useNear } from "./useNear";

type FoundLinkProps = {
  /** What it says it is, to look for another when it says another. */
  said: string;
  /** Looks for it while it is near the screen, and says where it is once it is found. What it answers ends that. */
  look: (take: (where: string) => void) => () => void;
  onOpen: (where: string) => void;
  /** The pointer is on it. */
  onNear?: () => void;
  children: ReactNode;
};

/** Words that open something, once it is known to be there. Until then, and when it is not, they are only words. */
export function FoundLink({ said, look, onOpen, onNear, children }: FoundLinkProps) {
  const [near, ref] = useNear();
  const [found, setFound] = useState<{ said: string; where: string } | null>(null);
  const where = found?.said === said ? found.where : null;
  const missing = where === null;
  const start = useEffectEvent(look);
  useEffect(() => (near && missing ? start((where) => setFound({ said, where })) : undefined), [near, missing, said]);
  return (
    <span
      ref={ref}
      {...(where !== null && {
        role: "link",
        tabIndex: 0,
        title: where,
        "data-file": true,
        onPointerEnter: onNear,
        onClick: (event) => {
          // What was selected in it was not pressed.
          if (getSelection()?.isCollapsed === false) return;
          event.stopPropagation();
          onOpen(where);
        },
        onKeyDown: (event) => {
          if (event.key === "Enter") onOpen(where);
        },
      })}
    >
      {children}
    </span>
  );
}
