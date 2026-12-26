import { useId, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

/** A part of a page that is long, and seldom read: its name opens it, and closes it. */
export function Fold({ name, actions, children }: { name: string; /** What is chosen for it, while it is open. */ actions?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="mt-6 flex flex-none flex-col gap-2">
      <div className="flex min-h-7 items-center gap-3">
        <h2>
          <button type="button" aria-expanded={open} aria-controls={id} className="-ml-1.5 flex h-7 items-center gap-1 rounded-r2 pr-1.5 pl-1.5 font-medium text-t1 transition-colors duration-120 hover:bg-hover" onClick={() => setOpen(!open)}>
            {name}
            <Icon name="chevron-right" size={14} className={`text-t3 transition-transform duration-160 ease-out ${open ? "rotate-90" : ""}`} />
          </button>
        </h2>
        {open && actions && <div className="ml-auto flex min-w-0">{actions}</div>}
      </div>
      <div id={id} hidden={!open} className="flex flex-col gap-4">
        {open && children}
      </div>
    </section>
  );
}
