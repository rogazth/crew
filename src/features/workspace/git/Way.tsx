import type { ReactNode } from "react";
import { CardRow } from "../../../kit/Card";
import type { Git } from "../../../lib/newWorkspace";
import { GitMark } from "./GitMark";

/** A git in a list of them; `of` null is a host of one's own. What there is to say of it is under its name, and at its end what is done. */
export function Way({ of, name, beside, fact, bad = false, press = false, children }: { of: Git | null; name: string; beside?: string | null | undefined; fact?: string | null | undefined; bad?: boolean; press?: boolean; children: ReactNode }) {
  return (
    <CardRow
      role="listitem"
      lead={{ logo: <GitMark of={of ?? "other"} size={16} /> }}
      name={name}
      beside={beside}
      fact={fact && <span role={bad ? "alert" : "status"}>{fact}</span>}
      bad={bad}
      title={fact ?? undefined}
      press={press}
    >
      {children}
    </CardRow>
  );
}
