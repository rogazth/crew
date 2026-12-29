import { useId, type ReactNode } from "react";
import { Switch } from "./Switch";

const NAME = "leading-5 font-medium text-t1";

/** Fields one after the other, straight on the surface they are on: only the space between them parts them. */
export function Form({ children }: { children: ReactNode }) {
  return <div className="grid gap-5">{children}</div>;
}

/** Short fields that share a line, where there is room for it: half of it each. */
export function FormLine({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-[minmax(0,1fr)] gap-5 @min-[560px]:grid-cols-[repeat(2,minmax(0,1fr))]">{children}</div>;
}

/** A field: its name, and under it what it is filled with, as wide as the form. */
export function FormField({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <span className={NAME}>{name}</span>
      {children}
    </label>
  );
}

/** Why what a field has can't be, or what went wrong with it, right under it. */
export const Problem = ({ children }: { children: string }) => (
  <p role="alert" className="text-label wrap-anywhere text-bad select-text">
    {children}
  </p>
);

/** A field that is filled with buttons: they start where its name does. */
export function FormButtons({ name, children }: { name: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <span id={id} className={NAME}>
        {name}
      </span>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** A field that is on or off: the one kind on a single line, its switch where the others start and its name right after it, which turns it too. */
export function FormSwitch({ name, on, disabled = false, onChange }: { name: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-w-0 items-start gap-2.5 justify-self-start">
      <Switch label={name} on={on} disabled={disabled} onChange={onChange} />
      <span className={`min-w-0 ${NAME}`}>{name}</span>
    </label>
  );
}
