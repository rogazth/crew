import { Icon } from "./Icon";
import { extOf, HEAD_LINES, kindOf, linesOf, numbersIn, rowsOf } from "../lib/library";

type FileCoverProps = {
  name: string;
  /** The address of its picture, for one that is a picture. Undefined until it comes, and null when it can't. */
  picture?: string | null | undefined;
  /** Its first words, for one that has them. The same. */
  words?: string | null | undefined;
};

/** A file small, as what it is: its picture, its first lines or its first rows. It fills what it is in, which has to be a place of its own (`relative`, and cut at its corners). */
export function FileCover({ name, picture, words }: FileCoverProps) {
  const kind = kindOf(name);
  if (kind === "other" || (kind === "picture" ? picture : words) === null) return <Unread ext={extOf(name)} />;
  if (kind === "picture") return picture ? <img src={picture} alt="" draggable={false} className="size-full object-cover transition-opacity duration-160 starting:opacity-0" /> : null;
  // Drawn at half their size: enough to know it by.
  return (
    <span aria-hidden className="absolute top-0 left-0 block h-[200%] w-[200%] origin-top-left scale-50 overflow-hidden mask-b-from-60% text-small text-t2">
      {words != null && (kind === "table" ? <Cells words={words} /> : kind === "code" ? <span className="block p-6 font-mono whitespace-pre">{words}</span> : <Lines words={words} />)}
    </span>
  );
}

function Lines({ words }: { words: string }) {
  return (
    <span className="flex flex-col gap-1.5 p-6">
      {linesOf(words, HEAD_LINES).map(({ title, text }, at) => (
        <span key={at} className={title ? "pt-1 text-name font-strong text-t1 first:text-dialog" : "text-body"}>
          {text}
        </span>
      ))}
    </span>
  );
}

function Cells({ words }: { words: string }) {
  const rows = rowsOf(words, HEAD_LINES);
  const numbers = numbersIn(rows);
  const across = Math.min(4, Math.max(1, ...rows.map((row) => row.length)));
  return (
    <span className="grid px-6 py-4" style={{ gridTemplateColumns: numbers.slice(0, across).map((are) => (are ? "minmax(0, 1fr)" : "minmax(0, 1.8fr)")).join(" ") }}>
      {rows.flatMap((row, down) =>
        Array.from({ length: across }, (_, at) => (
          <span key={`${down} ${at}`} className={`truncate py-2 text-body shadow-[0_1px_var(--line)] ${at < across - 1 ? "pr-4" : ""} ${down === 0 ? "font-strong text-t1" : ""} ${at > 0 && numbers[at] ? "text-right" : ""}`}>
            {row[at] || "\u00a0"}
          </span>
        )),
      )}
    </span>
  );
}

/** One that can't be shown says what it is. */
function Unread({ ext }: { ext: string }) {
  return (
    <span className="flex size-full flex-col items-center justify-center gap-1 text-t3">
      <Icon name="file" size={32} />
      <span className="text-small font-medium uppercase">{ext || "File"}</span>
    </span>
  );
}
