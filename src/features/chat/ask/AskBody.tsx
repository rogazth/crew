import { Fragment } from "react";
import { ScrollBox } from "../../../kit/ScrollBox";
import type { AskView } from "../../../lib/askView";
import { sidesSeen } from "../../../lib/change";
import { piecesOf, seen, type Piece } from "../../../lib/seen";

/** What it would run or write, and all that goes with it. Nothing is cut: what does not fit scrolls, and says so. */
export function AskBody({ kind, body, facts, prose }: Pick<AskView, "kind" | "body" | "facts" | "prose">) {
  if (body.length === 0 && facts.length === 0) return null;
  const changes = !prose && body.some(({ old }) => old);
  const parts = changes ? sidesSeen(body) : body.map(({ text, old = false }) => ({ old, pieces: piecesOf(seen(text, { spaces: kind === "command" })) }));
  return (
    <ScrollBox className="ask-body" tabIndex={0} role="group" aria-label="What it would do">
      {parts.length > 0 && (
        <div className="ask-words" data-prose={prose || undefined}>
          {parts.map(({ old, pieces }, at) => (
            <pre key={at} className={old ? `text-t3 ${prose ? "line-through decoration-faint" : ""}` : ""}>
              <Pieces pieces={pieces} />
            </pre>
          ))}
        </div>
      )}
      {facts.length > 0 && (
        <dl className="ask-facts">
          {facts.map(({ name, value }, at) => (
            <div key={at} className="contents">
              <dt className="text-t3 wrap-anywhere">{seen(name)}</dt>
              <dd className="whitespace-pre-wrap text-t1 wrap-anywhere">
                <Pieces pieces={piecesOf(seen(value))} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </ScrollBox>
  );
}

const Pieces = ({ pieces }: { pieces: readonly Piece[] }) =>
  pieces.map((piece, at) =>
    "empty" in piece ? (
      <span key={at} className="ask-gap">
        {piece.empty} empty lines
      </span>
    ) : (
      <Fragment key={at}>{piece.text}</Fragment>
    ),
  );
