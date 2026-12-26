import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "./Button";
import { Empty } from "./Empty";
import { Page, PageHead } from "./Page";
import { Waiting } from "./Waiting";

type ListPageProps = {
  title: string;
  /** The way to make one: in the head, or in the middle while there are none. */
  add: ReactNode;
  /** `list`: it has something to show. */
  standing: "loading" | "list" | "failed" | "off" | "empty";
  lead: ReactNode;
  none: string;
  /** In the place of `add`, when none can be made. */
  why?: string | null;
  /** What does not answer now, by name: what it has may be missing. */
  off: readonly string[];
  /** It was just come back to: the keys go to `add`, unless one of the list took them (BigCard's `from`) or they are somewhere else. */
  back: boolean;
  onRetry: () => void;
  children: ReactNode;
};

/** A place's list of its own things, whatever there is of it. */
export function ListPage({ title, add, standing, lead, none, why, off, back, onRetry, children }: ListPageProps) {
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
    <Page label={title}>
      <PageHead title={title}>{standing === "list" && adding}</PageHead>
      {standing === "loading" && <Waiting />}
      {standing === "empty" && (
        <Empty lead={lead} title={none}>
          {why ? <p>{why}</p> : <div className="mt-3">{adding}</div>}
        </Empty>
      )}
      {standing === "off" && <Empty lead={lead} title={isOff} />}
      {standing === "failed" && (
        <Empty lead={lead} title={`Could not load your ${title.toLowerCase()}`}>
          <Button small className="mt-3" onClick={onRetry}>
            Try again
          </Button>
        </Empty>
      )}
      {standing === "list" && (
        <div className="mt-5 flex flex-col gap-4">
          {children}
          {off.length > 0 && <p className="text-label text-t3">{isOff}</p>}
        </div>
      )}
    </Page>
  );
}
