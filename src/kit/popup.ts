import { matches, PHONE } from "../lib/media";
import "./popup.css";

/** What floats over the window: a menu, a popover. It grows from the button that opened it. While one is there the window is not dragged by its
 *  head (`floats`, shell/shell.css), so a press there closes it as one anywhere else does. */
export const POPUP =
  "floats relative flex max-h-(--available-height) origin-(--transform-origin) flex-col rounded-r3 bg-pop p-1 text-t1 shadow-float outline-none transition-[opacity,scale] duration-200 ease-out data-ending-style:opacity-0 data-ending-style:duration-100 data-starting-style:scale-96 data-starting-style:opacity-0";

/** Where it is put, for one with a DrawerHead: beside what opens it. On a phone it is at the foot of the window and never beside it, so it does not
 *  look for it again as the window behind moves (behind.ts): that would be at each frame. */
export const placed = () => ({ disableAnchorTracking: matches(PHONE) });

/** A line of a menu: its picture (Lead) and its words. What lights it is the list's own (Glide). Where one is chosen among them each has `data-fill="one"`, and the
 *  one that is, by its `aria-checked` or `aria-selected`, is filled (styles/index.css). Where several are, each starts with its box (PickMark). */
export const ITEM = "group/item relative flex h-7 flex-none items-center gap-2 rounded-r2 px-2.5 text-left outline-none data-disabled:opacity-45";

/** The lines of a menu that may be many: they scroll. */
export const LIST = "relative flex max-h-97 flex-col gap-px overflow-y-auto [scrollbar-width:none]";

/** A field of a form that opens what can be chosen: what it holds, and a chevron at its end (FIELD_MORE). */
export const FIELD =
  "group/field flex h-8 min-w-0 items-center gap-2 rounded-r2 bg-card px-2.5 text-left text-t1 shadow-lift transition-shadow duration-120 data-disabled:opacity-60 data-popup-open:shadow-field";
export const FIELD_MORE = "flex-none text-t3 transition-transform duration-150 ease-out group-data-popup-open/field:rotate-180";

/** Between what is alike in a menu and what is not. */
export const LINE = "mx-1.5 my-1 h-px flex-none bg-line";

/** The field at the top of a popup, which finds among its lines. */
export const FIND = "flex h-10 flex-none items-center gap-[9px] px-3.5 text-t3 shadow-[0_1px_var(--line)]";
