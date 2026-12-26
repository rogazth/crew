/** What floats over the window: a menu, a popover. It grows from the button that opened it. */
export const POPUP =
  "relative flex max-h-(--available-height) origin-(--transform-origin) flex-col rounded-r3 bg-pop p-1 text-t1 shadow-float outline-none transition-[opacity,scale] duration-200 ease-out data-ending-style:opacity-0 data-ending-style:duration-100 data-starting-style:scale-96 data-starting-style:opacity-0";

/** A line of a menu. What lights it is the list's own (Glide). */
export const ITEM = "relative flex h-8 flex-none items-center gap-2 rounded-r2 pr-[9px] pl-1.5 outline-none data-disabled:opacity-45";

/** The lines of a menu that may be many: they scroll. */
export const LIST = "relative flex max-h-97 flex-col overflow-y-auto [scrollbar-width:none]";
