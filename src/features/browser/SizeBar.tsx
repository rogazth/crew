import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { Field } from "../../kit/Field";
import { IconButton } from "../../kit/IconButton";
import { Segmented } from "../../kit/Segmented";
import { PRESETS, presetOf, presetSize, typedSide, type Size } from "../../lib/browser/size";
import { controlsOf } from "../../state/browserControls";
import { useDriven } from "../../state/browserHolds";
import { setSize, sizeOf, useSizes } from "../../state/browserSizes";

const OPTIONS = PRESETS.map(({ id, name }) => ({ id, label: name, icon: id }));

/** Under a page's bar while it is held to a size: which one, and the way out. An agent that has the page leaves it as it is. */
export function SizeBar({ id, onClose }: { id: string; onClose: (press: MouseEvent) => void }) {
  const preset = useSizes((sizes) => (sizes[id] ? presetOf(sizes[id]) : null));
  const driven = useDriven(id);
  const swap = () => {
    const { width, height } = sizeOf(id)!;
    setSize(id, { width: height, height: width });
  };
  return (
    <div role="group" aria-label="Size of the page" className="flex items-center gap-1 px-2.5 pb-1.5">
      <Segmented label="Preset sizes" options={OPTIONS} value={preset} disabled={driven} onChange={(next) => setSize(id, presetSize(next))} />
      <span className="ml-1 flex items-center gap-1">
        <Side id={id} side="width" label="Width" disabled={driven} />
        <IconButton icon="swap" label="Swap width and height" disabled={driven} onClick={swap} />
        <Side id={id} side="height" label="Height" disabled={driven} />
      </span>
      <IconButton icon="x" label="Close responsive view" disabled={driven} className="ml-auto" onClick={onClose} />
    </div>
  );
}

/** One side of it, which also says what it is while the page is dragged. */
function Side({ id, side, label, disabled }: { id: string; side: keyof Size; label: string; disabled: boolean }) {
  const value = useSizes((sizes) => sizes[id]?.[side] ?? 0);
  const [typed, setTyped] = useState<string | null>(null);
  const apply = () => {
    setTyped(null);
    const size = sizeOf(id);
    if (size && typed !== null) setSize(id, { ...size, [side]: typedSide(typed, value) });
  };
  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    const field = event.currentTarget;
    if (event.key === "Enter") apply();
    else if (event.key !== "Escape") return;
    // First what was there comes back, then the keys go to the page.
    else if (typed !== null) setTyped(null);
    else return controlsOf(id)?.focus();
    event.preventDefault();
    // Selecting one that was left meanwhile would bring the keys back to it.
    requestAnimationFrame(() => document.activeElement === field && field.select());
  };
  return (
    <Field
      aria-label={label}
      data-tip={label}
      inputMode="numeric"
      maxLength={5}
      disabled={disabled}
      value={typed ?? value}
      onChange={({ target }) => setTyped(target.value)}
      onFocus={({ target }) => target.select()}
      onBlur={apply}
      onKeyDown={press}
      className="w-13 px-1! text-center tabular-nums disabled:opacity-45"
    />
  );
}
