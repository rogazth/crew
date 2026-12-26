import type { ComponentProps } from "react";
import { Icon } from "./Icon";
import "./scrollBox.css";

/** What may be taller than its place, and has to be read whole: it scrolls there, and says so while there is more of it below. */
export function ScrollBox({ className = "", children, ...rest }: ComponentProps<"div">) {
  return (
    <div className={`scroll-box ${className}`}>
      <div data-fade className="scroll-box-view" {...rest}>
        {children}
      </div>
      {/* For the eye and the pointer: the keys scroll the box itself. */}
      <button type="button" aria-hidden tabIndex={-1} data-by-scroll className="scroll-box-more" onMouseDown={(event) => event.preventDefault()} onClick={({ currentTarget }) => onward(currentTarget.previousElementSibling!)}>
        More below
        <Icon name="chevron-down" size={13} />
      </button>
    </div>
  );
}

function onward(view: Element) {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  view.scrollBy({ top: view.clientHeight * 0.8, behavior: still ? "instant" : "smooth" });
}
