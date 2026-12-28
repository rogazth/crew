import { Icon } from "./Icon";

/**
 * Empties the field it is beside, in one label with it: there while something is written. What listens to the field hears it as it hears the
 * keys, and the keys stay in it, so on a phone the keyboard does too. By the pointer: the keys do it with Escape.
 */
export function Clear() {
  return (
    <button
      type="button"
      aria-label="Clear"
      tabIndex={-1}
      className="relative -mr-0.5 grid size-4 flex-none place-items-center rounded-full bg-box text-t3 hover:bg-on hover:text-t1 [:placeholder-shown~&]:hidden in-data-phone:mr-0 in-data-phone:size-5 in-data-phone:after:absolute in-data-phone:after:-inset-3"
      onMouseDown={(event) => event.preventDefault()}
      onClick={({ currentTarget }) => empty(currentTarget.closest("label")!.querySelector("input")!)}
    >
      <Icon name="x" size={10} />
    </button>
  );
}

const write = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

/** By its prototype's own: React keeps the last value it was given by the other, and would take this for no change. */
function empty(field: HTMLInputElement) {
  write.call(field, "");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
