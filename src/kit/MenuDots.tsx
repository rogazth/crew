import { Icon, type IconName } from "./Icon";

const LOOK = {
  over: "size-6 bg-card shadow-lift group-focus-within/card:opacity-100",
  row: "size-5 hover:bg-on",
};

/** The ⋯ of a card, for the menu that a right click on it opens: it opens the same one, under itself. It shows as the card is pointed at, or has the keys.
 *  `row`: in a line of a list, in the place of what its end shows. `only`: what there is to do, where that is one thing: it is that button, which asks. */
export function MenuDots({ of, look = "over", only, className }: { of: string; look?: keyof typeof LOOK; only?: { name: string; icon: IconName } | undefined; className: string }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={only ? `${only.name} ${of}` : `More about ${of}`}
      aria-haspopup="menu"
      className={`no-drag absolute grid place-items-center rounded-[6px] text-t2 opacity-0 transition-opacity duration-120 group-hover/card:opacity-100 hover:text-t1 ${LOOK[look]} ${className}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: left, clientY: bottom + 4 }));
      }}
    >
      <Icon name={only?.icon ?? "more"} size={15} />
    </button>
  );
}
