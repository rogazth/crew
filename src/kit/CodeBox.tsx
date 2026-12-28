import type { ReactNode, Ref } from "react";
import { CopyButton } from "./CopyButton";
import "./sides.css";

type CodeBoxProps = {
  /** The file it is, or its language. With neither it has no head, and Copy is beside its first line. */
  head: ReactNode;
  /** What Copy takes. */
  text: string;
  label?: string;
  /** What else can be done with it, before Copy. */
  aside?: ReactNode;
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
};

/** A block of code on a soft square: what it is and Copy over it, always there, and what is wider than it scrolls to its side. */
export function CodeBox({ head, text, label = "Copy code", aside, ref, children }: CodeBoxProps) {
  const copy = <CopyButton text={text} label={label} className="md-copy" />;
  return (
    <div ref={ref} className="md-code" data-bare={head ? undefined : ""}>
      {head && (
        <div className="md-head">
          <span className="min-w-0 flex-1 truncate">{head}</span>
          {aside}
          {copy}
        </div>
      )}
      {children}
      {!head && copy}
    </div>
  );
}
