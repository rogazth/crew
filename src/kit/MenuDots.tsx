import { Icon } from "./Icon";

/** The ⋯ of a card, for the menu that a right click on it opens: it opens the same one, under itself. It shows as the card is pointed at, or has the keys. */
export function MenuDots({ of, className }: { of: string; className: string }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={`More about ${of}`}
      aria-haspopup="menu"
      className={`no-drag absolute grid size-6 place-items-center rounded-[6px] bg-card text-t2 opacity-0 shadow-lift transition-opacity duration-120 group-focus-within/card:opacity-100 group-hover/card:opacity-100 hover:text-t1 ${className}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: left, clientY: bottom + 4 }));
      }}
    >
      <Icon name="more" size={15} />
    </button>
  );
}
