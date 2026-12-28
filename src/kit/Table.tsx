import { useState, type ReactNode } from "react";
import type { Token, Tokens } from "../lib/markdown";
import { saveBytes } from "../lib/saveBytes";
import { asCsv, asTabs, cellWords, nextSort, sorted, type Sort } from "../lib/table";
import { CopyButton } from "./CopyButton";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";

const ORDER = { up: "ascending", down: "descending" } as const;

/** A table: a press on a column's name sorts by it, and what is copied or downloaded is as it is seen. `coming`: it is still being written, and nothing is done with it yet. */
export function Table({ table, coming, draw }: { table: Tokens.Table; coming: boolean; draw: (tokens: Token[]) => ReactNode }) {
  const [sort, setSort] = useState<Sort | null>(null);
  const names = table.header.map(({ tokens }) => cellWords(tokens));
  const said = table.rows.map((row) => row.map(({ tokens }) => cellWords(tokens)));
  const order = sorted(said, coming ? null : sort);
  const rows = () => [names, ...order.map((at) => said[at]!)];
  const align = (one: Tokens.TableCell) => (one.align ? { style: { textAlign: one.align } } : {});
  return (
    <div className="md-sheet">
      <div className="md-table sides" data-by-scroll tabIndex={0} role="group" aria-label="Table">
        <table>
          <thead>
            <tr>
              {table.header.map((one, at) => {
                const way = sort?.column === at ? (sort.down ? "down" : "up") : null;
                const end = one.align === "right";
                const button = (
                  <button type="button" className="md-sort" data-on={way !== null || undefined} disabled={coming} aria-label={names[at] ? `Sort by ${names[at]}` : "Sort"} onClick={() => setSort(nextSort(sort, at))}>
                    <Icon name={way === null ? "sort" : way === "up" ? "chevron-up" : "chevron-down"} size={14} />
                  </button>
                );
                return (
                  <th key={at} {...align(one)} data-end={end || undefined} {...(way && !coming && { "aria-sort": ORDER[way] })}>
                    {end && button}
                    {draw(one.tokens)}
                    {!end && button}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {order.map((at) => (
              <tr key={at}>
                {table.rows[at]!.map((one, column) => (
                  <td key={column} {...align(one)}>
                    {draw(one.tokens)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="md-sheet-acts" inert={coming}>
        <CopyButton text={asTabs(rows())} label="Copy table" />
        <IconButton icon="download" label="Download CSV" onClick={() => saveBytes(new Blob([asCsv(rows())], { type: "text/csv" }), "table.csv")} />
      </div>
    </div>
  );
}
