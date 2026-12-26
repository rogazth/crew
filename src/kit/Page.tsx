import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { sayCut } from "./sayCut";
import { useLanding } from "./useLanding";

/** A place's page: its head, and under it what it holds, in one column. What is inside lays itself out by the column's width (`@container`),
 *  for the same page is drawn in the middle and in the right side. `lands`: the keys go on from it when what had them is gone.
 *  A field the keys go to is not left behind the foot of its form (EditFoot). */
export function Page({ label, lands = false, children }: { label: string; lands?: boolean; children: ReactNode }) {
  const page = useLanding<HTMLDivElement>(lands);
  return (
    <div ref={page} role="region" aria-label={label} tabIndex={-1} className="outline-none @container min-h-0 flex-1 overflow-y-auto has-data-foot:scroll-pb-22">
      <div className="mx-auto flex min-h-full max-w-[864px] flex-col px-4 pt-6 pb-16 @min-[560px]:px-8">{children}</div>
    </div>
  );
}

type PageHeadProps = {
  title: string;
  /** Its own picture, before its name: a page of a thing that is known by it. */
  picture?: ReactNode;
  /** What it is inside of: the way back there, over the title. A place's own page has none. */
  back?: { name: string; go: () => void };
  /** Something of its own under its name: a fact, never an explanation. */
  fact?: ReactNode;
  /** What is done from here, at the right. */
  children?: ReactNode;
};

/** A page's title, with what is done from here at the end of its line. */
export function PageHead({ title, picture, back, fact, children }: PageHeadProps) {
  return (
    <header className="flex flex-none flex-col">
      {back && (
        <button
          type="button"
          aria-label={`Back to ${back.name}`}
          className="no-drag -mt-1 mb-2 -ml-1.5 flex h-7 items-center gap-1 self-start rounded-r2 pr-2 pl-1 text-label text-t3 transition-colors duration-120 hover:text-t1"
          onClick={back.go}
        >
          <Icon name="back" size={14} />
          {back.name}
        </button>
      )}
      <div className="flex min-h-8 items-center gap-4">
        {picture && <span className="-mr-1 flex-none">{picture}</span>}
        <h1 onPointerEnter={(event) => sayCut(event.currentTarget)} className="min-w-0 flex-1 truncate text-dialog font-strong text-t1">
          {title}
        </h1>
        {children && <div className="flex flex-none items-center gap-2">{children}</div>}
      </div>
      {fact && <div className="text-label text-t3">{fact}</div>}
    </header>
  );
}

/** What is under a form: its name, and what it holds under it, as a field's. */
export function PagePart({ name, among, actions, children }: { name: string; /** Which one of several it shows: beside its name, or under it where there is little room. */ among?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-6 flex flex-none flex-col gap-2">
      <div className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="leading-5 font-medium text-t1">{name}</h2>
        {among && <div className="order-last min-w-0 basis-full @min-[560px]:order-none @min-[560px]:flex-1 @min-[560px]:basis-0">{among}</div>}
        {actions && <div className="ml-auto flex flex-none">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
