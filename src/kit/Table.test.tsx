import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Markdown } from "./Markdown";

const TABLE = "| Bird | Seen |\n|---|---|\n| ibis | 3 |\n| crane | ";
const waits = (text: string, growing: boolean) => {
  const html = renderToStaticMarkup(<Markdown text={text} growing={growing} />);
  return [/class="md-sheet-acts" inert/.test(html), /class="md-sort" disabled/.test(html)];
};

it("nothing is done with a table while it is still being written", () => {
  expect(waits(TABLE, true)).toEqual([true, true]);
});

it("it can be used once what is being written is after it, or nothing is", () => {
  expect(waits(`${TABLE}2 |\n\nAnd then`, true)).toEqual([false, false]);
  expect(waits(TABLE, false)).toEqual([false, false]);
});
