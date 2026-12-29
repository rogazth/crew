import { Fragment, useContext, type ComponentProps, type ReactNode } from "react";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { InDialog } from "./inDialog";
import { PHONE } from "../lib/media";
import { OverPage } from "./overPage";
import { sayCut } from "./sayCut";
import { useLanding } from "./useLanding";
import { useLeft } from "./useLeft";
import { useMedia } from "./useMedia";

/**
 * Where every page's head stands, so none of it moves from one to another: 40 from the top and 32 from the edge, or 24 and 16 where there is little
 * room, in one column as wide as `--page-column` (Settings have their own). What is in a page may be narrower, from its left.
 */
const COLUMN = "mx-auto flex w-full max-w-(--page-column,1158px) flex-col px-4 pt-(--page-top,24px) @min-[560px]:px-8 @min-[560px]:pt-(--page-top,40px)";
/** In a dialog it goes on from the head of that, as wide as its room. */
const WITHIN = "flex w-full flex-col px-5 pt-3";
/** A bar that takes room has it before there is anything to scroll. */
const GUTTER = "[scrollbar-gutter:stable]";

/** A place's page: its head, and under it what it holds, in one column. What is inside lays itself out by the column's width (`@container`),
 *  for the same page is drawn in the middle and in the right side. `lands`: the keys go on from it when what had them is gone.
 *  `of`: what it is of (lib/left.ts). Come back to, it is as far down as it was left.
 *  A field the keys go to is not left behind the foot of its form (EditFoot). */
export function Page({ label, of, lands = false, children }: { label: string; of?: string | undefined; lands?: boolean; children: ReactNode }) {
  const page = useLanding<HTMLDivElement>(lands);
  useLeft(page, of);
  const within = useContext(InDialog);
  const over = useContext(OverPage);
  return (
    <div ref={page} data-first={within || undefined} role="region" aria-label={label} tabIndex={-1} className={`outline-none @container min-h-0 flex-1 overflow-y-auto has-data-foot:scroll-pb-22 ${within ? "[scrollbar-width:none]" : GUTTER}`}>
      {!within && over}
      <div className={`relative min-h-full ${within ? `pb-6 ${WITHIN}` : `pb-16 ${COLUMN}`}`}>{children}</div>
    </div>
  );
}

/** A page whose list is long: it scrolls by itself (kit/lines.css, in the same column), and the `top` stays. On a phone nothing does: all of it
 *  scrolls (`data-scrolls`, which useRows.ts knows). */
export function ListedPage({ label, top, children, ...rest }: { label?: string; top: ReactNode } & Omit<ComponentProps<"div">, "aria-label" | "className">) {
  const phone = useMedia(PHONE);
  return (
    <div
      {...(label && { role: "region", "aria-label": label })}
      data-scrolls={phone || undefined}
      className="@container flex min-h-0 w-full flex-1 flex-col [--column-width:var(--page-column,1158px)] [--inset:8px] @min-[560px]:[--inset:24px]"
      {...rest}
    >
      <div className={`flex-none overflow-x-clip overflow-y-hidden ${GUTTER}`}>
        <div className={`pb-2 ${COLUMN}`}>{top}</div>
      </div>
      {children}
    </div>
  );
}

/** `over`: what that one is inside of in turn, from the outermost. `mark`: how one is known from outside, where things are let go on it. */
type Step = { name: string; go: () => void; mark?: string };
export type BackTo = Step & { over?: readonly Step[] };

type PageHeadProps = {
  title: string;
  /** Its own picture, for a page of a thing that is known by it: after its name, which starts where every title does. */
  picture?: ReactNode;
  /** The same before its name, for a page of one that is known by it at once: 32 high at most. */
  lead?: ReactNode;
  /** What it is inside of: the way back there, over the title. A place's own page has none. */
  back?: BackTo;
  /** In the place of the title, while it is typed over. */
  naming?: ReactNode;
  /** Something of its own under its name: a fact, never an explanation. */
  fact?: ReactNode;
  /** What is done from here, at the right. */
  children?: ReactNode;
};

/** How many steps of the way back there is room for in a wide page. */
const KEPT = 4;
/** The middle of a way: where there is little room only its ends are there, and of a very long one neither in a wide page. */
const gone = (at: number, count: number) => (at === 0 || at === count - 1 ? "" : count - 1 > KEPT ? "hidden" : "hidden @min-[560px]:flex");

/** A page's title, with what is done from here at the end of its line. On a phone the way back is the window's own (shell/phone), the same over every page. */
export function PageHead({ title, picture, lead, back, naming, fact, children }: PageHeadProps) {
  const within = useContext(InDialog);
  const phone = useMedia(PHONE);
  // Under the way back there, where a name has the width of the phone and no way to be read whole.
  const twoLines = phone && !within && back !== undefined;
  return (
    <header className="flex flex-none flex-col">
      {back && !within && !phone && (
        // In the air that is over every title, so it moves none. A long way is on its one line, and gives up its middle.
        <div className="-mt-6 -ml-1.5 flex h-6 max-w-full items-center self-start text-label text-t3 @min-[560px]:-mt-9 @min-[560px]:mb-2 @min-[560px]:h-7">
          {[...(back.over ?? []), back].map(({ name, go, mark }, at, all) => (
            <Fragment key={at}>
              {at === all.length - 1 && at > 1 && (
                <span className={`flex-none ${at > KEPT ? "" : "@min-[560px]:hidden"}`}>
                  <span className="text-faint">/</span>
                  <span className="px-1">…</span>
                </span>
              )}
              {at > 0 && <span className={`flex-none text-faint ${gone(at, all.length)}`}>/</span>}
              <button
                type="button"
                aria-label={`Back to ${name}`}
                data-folder={mark}
                data-spot={mark !== undefined || undefined}
                className={`no-drag flex h-full min-w-8 items-center ${gone(at, all.length)} gap-1 rounded-r2 transition-colors duration-120 hover:text-t1 ${at === 0 ? "pr-2 pl-1" : "px-2"}`}
                onClick={go}
              >
                {at === 0 && <Icon name="back" size={14} />}
                <span className="truncate">{name}</span>
              </button>
            </Fragment>
          ))}
        </div>
      )}
      {/* As high with a button as without one, which there is 40: the title is in the same place. */}
      <div className={`flex items-center gap-4 ${phone && !within ? "min-h-10" : "min-h-8"}`}>
        {/* There is no air over the title for it there. */}
        {back && within && <IconButton icon="back" label={`Back to ${back.name}`} className="-mr-2.5 -ml-1.5" onClick={back.go} />}
        <div className={`flex min-w-0 flex-1 items-center gap-2.5 ${twoLines ? "min-h-8" : "h-8"}`}>
          {lead && <span className="flex-none">{lead}</span>}
          {naming || (
            <h1 onPointerEnter={(event) => sayCut(event.currentTarget)} className={`min-w-0 font-medium text-t1 ${twoLines ? "line-clamp-2 wrap-anywhere" : "truncate"} ${within ? "text-name" : "text-title"}`}>
              {title}
            </h1>
          )}
          {picture && <span className="flex-none">{picture}</span>}
        </div>
        {children && <div className="flex flex-none items-center gap-2">{children}</div>}
      </div>
      {fact && <div className="text-label text-t3">{fact}</div>}
    </header>
  );
}

/** What is under a form: its name, and what it holds under it, as a field's. */
export function PagePart({
  name,
  among,
  actions,
  children,
}: {
  name: string;
  /** Which one of several it shows: beside its name, or under it where there is little room. */ among?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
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
