import { Fragment, type CSSProperties, type ReactNode } from "react";
import { FileName } from "../../kit/FileName";
import { Markdown } from "../../kit/Markdown";
import { filesIn } from "../../lib/composing";
import { quotesOf } from "../../lib/extras";
import { plainMentions, splitCrewLinks } from "../../lib/crewRefs";
import { refOfCode } from "../../lib/fileRefs";
import { openLink } from "../../lib/links";
import { layoutOf, type DrawnItem, type Layout } from "../../lib/lists";
import { cutOf, marksIn, type Marked } from "../../lib/marks";
import { Someone } from "./Someone";
import "./words.css";

/** A longer message is something that was pasted: it is looked at for no marks. */
const LONGEST = 60_000;
const NO_LAYOUT: Layout = { items: new Map(), fences: [] };

/**
 * What the person wrote, with its lines as they are: its lists, links, code and names as the field drew them, by the same reading (lib/lists.ts,
 * lib/marks.ts). What is not surely one of them is drawn letter by letter: people paste logs, patterns and tags.
 */
export function MyWords({ text }: { text: string }) {
  const { quotes, rest } = quotesOf(text);
  if (quotes.length === 0) return <Lines text={text} />;
  return (
    <>
      {quotes.map((quote, at) => (
        <blockquote key={at} className="words-quote">
          <Lines text={quote} />
        </blockquote>
      ))}
      {rest && <Lines text={rest} />}
    </>
  );
}

function Lines({ text }: { text: string }) {
  const lines = text.split("\n");
  const long = text.length > LONGEST;
  const { items, fences } = long ? NO_LAYOUT : layoutOf(lines);
  const parts: ReactNode[] = [];
  /** Lines that are only words go together, as one text. */
  let words: ReactNode[] = [];
  const flush = (at: number) => {
    // An empty line at the end has no height without another.
    if (words.length > 0) parts.push(<div key={`words ${at}`}>{words}{lines[at - 1] === "" && "\n"}</div>);
    words = [];
  };
  if (long) words.push(<Fragment key="all">{named(text)}</Fragment>);
  for (let at = 0; !long && at < lines.length; at += 1) {
    const line = lines[at]!;
    const fence = fences.find(({ first }) => first === at);
    const item = items.get(at);
    if (fence) {
      flush(at);
      parts.push(<Markdown key={at} text={lines.slice(at, fence.last + 1).join("\n")} className="py-1" />);
      at = fence.last;
    } else if (item) {
      flush(at);
      parts.push(
        <Item key={at} item={item}>
          {marked(line, marksIn(line), item.opens, line.length)}
        </Item>,
      );
    } else words.push(<Fragment key={at}>{words.length > 0 && "\n"}{marked(line, marksIn(line), 0, line.length)}</Fragment>);
  }
  flush(lines.length);
  return <div className="words whitespace-pre-wrap">{parts}</div>;
}

function Item({ item: { depth, digits, label, box }, children }: { item: DrawnItem; children: ReactNode }) {
  return (
    <div role="listitem" className="li" style={{ "--depth": depth, "--digits": digits } as CSSProperties}>
      <span className="li-mark" {...(box ? { "data-box": box, role: "img", "aria-label": box === "done" ? "Done" : "Not done" } : !label && { "data-bullet": "" })}>
        {label}
      </span>
      {children}
    </div>
  );
}

/** The words of a line from one place to another, with the marks that are in them. */
function marked(line: string, marks: readonly Marked[], from: number, to: number): ReactNode[] {
  const drawn: ReactNode[] = [];
  let at = from;
  for (const mark of marks) {
    if (mark.from < at || mark.to > to) continue;
    drawn.push(...named(line.slice(at, mark.from), at));
    drawn.push(<Mark key={mark.from} line={line} mark={mark} marks={marks} />);
    at = mark.to;
  }
  drawn.push(...named(line.slice(at, to), at));
  return drawn;
}

function Mark({ line, mark: { kind, from, to, start, end, url, keeps }, marks }: { line: string; mark: Marked; marks: readonly Marked[] }) {
  const words = line.slice(start, end);
  const inside = () => marked(line, marks.filter((one) => one.from >= start && one.to <= end), start, end);
  const quiet = (sign: string) => keeps && <span className="write-quiet">{sign}</span>;
  if (kind === "code") {
    const code = plainMentions(words);
    return (
      <FileName of={refOfCode(code)}>
        <code className="rounded-r1 bg-box px-[5px] py-px font-mono text-[0.88em] leading-none">{code}</code>
      </FileName>
    );
  }
  if (kind === "strong") return <strong>{inside()}</strong>;
  if (kind === "em")
    return (
      <>
        {quiet(line.slice(from, start))}
        <em>{inside()}</em>
        {quiet(line.slice(end, to))}
      </>
    );
  const cut = kind === "address" && cutOf(words);
  return (
    <a
      href={url}
      title={url}
      draggable={false}
      className="write-link"
      onClick={(event) => {
        event.preventDefault();
        openLink(url!, event);
      }}
    >
      {cut ? (
        <>
          {words.slice(0, cut.from)}
          <span className="words-cut">{words.slice(cut.from, cut.to)}</span>
          {words.slice(cut.to)}
        </>
      ) : (
        words
      )}
    </a>
  );
}

/** Plain words, with whoever and whatever file is named in them. */
function named(text: string, key = 0): ReactNode[] {
  if (!text.includes("@")) return text ? [text] : [];
  return splitCrewLinks(text).flatMap((piece, at): ReactNode[] => {
    if (piece.kind === "ref") return [<Someone key={`${key} ${at}`} id={piece.id} name={piece.name} />];
    const drawn: ReactNode[] = [];
    let done = 0;
    for (const { from, to, path } of filesIn(piece.text)) {
      drawn.push(
        piece.text.slice(done, from),
        <FileName key={`${key} ${at} ${from}`} of={refOfCode(path)}>
          {piece.text.slice(from, to)}
        </FileName>,
      );
      done = to;
    }
    return [...drawn, piece.text.slice(done)];
  });
}
