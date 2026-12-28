import type { DiffLine } from "../lib/diff";
import "./diff.css";

const SIGNS = { old: "\u2212", new: "+", same: "", part: "" };

/**
 * A change, line by line: what goes and what comes, each with its sign in a column of its own, on a ground of its own. The words are those of the
 * text, so copying them copies code. `wrap`: a long line goes on under itself, where nothing may be out of sight.
 */
export function Diff({ lines, wrap = false }: { lines: readonly DiffLine[]; wrap?: boolean }) {
  return (
    <code className="diff" data-wrap={wrap || undefined}>
      {lines.map((line, at) => {
        const Tag = line.side === "old" ? "del" : line.side === "new" ? "ins" : "span";
        return (
          <Tag key={at} className="diff-line" data-side={line.side}>
            <i aria-hidden>{SIGNS[line.side]}</i>
            {"text" in line ? <span>{`${line.text}\n`}</span> : <span className="diff-gap">{line.empty} empty lines</span>}
          </Tag>
        );
      })}
    </code>
  );
}
