import { Fragment } from "react";
import { inked } from "../lib/outputText";
import { inkOf } from "./ink";

/** What a command printed, in its colours and without its codes. */
export function Inked({ text }: { text: string }) {
  return inked(text).map((span, at) => {
    const look = inkOf(span);
    return look ? (
      <span key={at} className={look}>
        {span.text}
      </span>
    ) : (
      <Fragment key={at}>{span.text}</Fragment>
    );
  });
}
