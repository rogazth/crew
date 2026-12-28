import { describe, expect, it } from "vitest";
import { isFormula, type Formula } from "./formulas";
import { markdownReader, type Token, type Tokens } from "./markdown";

function formulasIn(text: string): [string, boolean][] {
  const all = (tokens: readonly Token[] = []): Token[] => tokens.flatMap((token) => [token, ...all((token as Tokens.Generic).tokens), ...((token as Tokens.List).items ?? []).flatMap((item) => all(item.tokens))]);
  return all(markdownReader()(text, false)).flatMap((token) => (token.type === "formula" ? [[(token as Formula).text, (token as Formula).block]] : [])) as [string, boolean][];
}

describe("formulas", () => {
  it.each<[string, [string, boolean][]]>([
    ["Like $$e^{i\\pi} + 1 = 0$$ and more", [["e^{i\\pi} + 1 = 0", false]]],
    ["A sum:\n$$\n\\sum_{k=1}^{n} k\n$$\nand on", [["\\sum_{k=1}^{n} k", true]]],
    ["\\[ a = b \\]", [["a = b", true]]],
    ["so \\(x_1\\) and \\[y\\] here", [["x_1", false], ["y", false]]],
    ["- one $x^2$\n- two", [["x^2", false]]],
    ["with $n$ of $n - 1$, $2n + 1$ and $\\alpha$.", [["n", false], ["n - 1", false], ["2n + 1", false], ["\\alpha", false]]],
  ])("reads %j", (text, found) => expect(formulasIn(text)).toEqual(found));

  it.each([
    "It costs $5 and $10",
    "From $5-$10, or $5/$10",
    "Paid $5 = 10€, got 3$.",
    "US$5 to CA$6",
    "Set $HOME and $PATH, or $HOME:$PATH",
    "`$x^2$` and \\$x^2\\$",
    "A $5 bill, then $ and $$ alone",
    "$user_id$ and $MY_VAR$",
    "```\n$$x^2$$\n```",
    "Open $$x^2\n\nand never closed$$",
  ])("leaves %j", (text) => expect(formulasIn(text)).toEqual([]));

  it("takes one that is surely one", () => {
    expect(["a_b", "f(x)", "x", "a = b", "\\frac{1}{2}", "x^2 + y^2"].map(isFormula)).toEqual([true, true, true, true, true, true]);
    expect(["5", "HOME", "5 or 6", "a b"].map(isFormula)).toEqual([false, false, false, false]);
  });
});
