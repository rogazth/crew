import { kindOf, numbersIn, rowsOf } from "../lib/library";
import { Markdown } from "./Markdown";

/** The most rows of a table that are drawn. */
const ROWS = 500;

/** What a file says, whole, by its kind: a page, a table, or its lines as they are. */
export function FileWords({ name, words }: { name: string; words: string }) {
  const kind = kindOf(name);
  if (kind === "table") return <Table words={words} />;
  return kind === "code" ? <pre className="overflow-x-auto font-mono text-small leading-5">{words}</pre> : <Markdown text={words} />;
}

function Table({ words }: { words: string }) {
  const all = rowsOf(words, ROWS);
  const [head = [], ...rows] = all;
  // The first one says which each row is.
  const numbers = numbersIn(all).map((are, at) => are && at > 0);
  const cell = (at: number) => `py-2 pr-6 last:pr-0 align-top shadow-[0_1px_var(--line)] ${numbers[at] ? "text-right tabular-nums" : "text-left"}`;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {head.map((name, at) => (
              <th key={at} className={`${cell(at)} font-medium`}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, down) => (
            <tr key={down}>
              {head.map((_, at) => (
                <td key={at} className={cell(at)}>
                  {row[at]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
