import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "./Button";
import { Empty } from "./Empty";
import { Page, PageHead, type BackTo } from "./Page";
import { Waiting } from "./Waiting";

type ListPageProps = {
  title: string;
  /** What it is of (lib/left.ts): come back to, it is as far down as it was left. */
  of: string;
  /** Its own picture, before its name, and what it is inside of: for the list of one of a place's own. */
  picture?: ReactNode;
  inside?: BackTo;
  /** In the place of its title, while it is typed over. */
  naming?: ReactNode;
  /** The way to make one: in the head, or in the middle while there are none. */
  add: ReactNode;
  /** `list`: it has something to show. */
  standing: "loading" | "list" | "failed" | "off" | "empty";
  lead: ReactNode;
  none: string;
  /** What does not answer now, by name: what it has may be missing. */
  off: readonly string[];
  /** It was just come back to: the keys go to `add`, unless one of the list took them (BigCard's `from`) or they are somewhere else. */
  back: boolean;
  onRetry: () => void;
  /** Tries the machines that do not answer again. */
  onWake: () => void;
  /** What it holds shows how it will be while it loads. */
  waiting?: boolean;
  children: ReactNode;
};

/** A place's list of its own things, whatever there is of it. */
export function ListPage({ title, of, picture, inside, naming, add, standing, lead, none, off, back, onRetry, onWake, waiting = false, children }: ListPageProps) {
  const adds = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (back && document.activeElement === document.body) adds.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [back]);
  const adding = (
    <span ref={adds} className="contents">
      {add}
    </span>
  );
  const isOff = off.length === 1 ? `${off[0]} is off` : `${off.slice(0, -1).join(", ")} and ${off.at(-1)} are off`;
  return (
    <Page label={title} of={of} lands={inside !== undefined}>
      <PageHead title={title} picture={picture} naming={naming} {...(inside && { back: inside })}>
        {standing === "list" && adding}
      </PageHead>
      {standing === "loading" && !waiting && <Waiting />}
      {standing === "empty" && (
        <Empty of="page" lead={lead} title={none}>
          {adding}
        </Empty>
      )}
      {(standing === "off" || standing === "failed") && (
        <Empty of="page" lead={lead} title={standing === "off" ? isOff : `Could not load your ${inside ? "files" : title.toLowerCase()}`}>
          <Button onClick={standing === "off" ? onWake : onRetry}>Try again</Button>
        </Empty>
      )}
      {(standing === "list" || (waiting && standing === "loading")) && (
        <div className="mt-7 flex flex-1 flex-col gap-4">
          {children}
          {off.length > 0 && <p className="text-label text-t3">{isOff}</p>}
        </div>
      )}
    </Page>
  );
}
