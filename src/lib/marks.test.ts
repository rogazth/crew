import { describe, expect, it } from "vitest";
import { cutOf, isAddress, marksIn } from "./marks";

/** Each as its kind and its words. */
const read = (line: string) => marksIn(line).map(({ kind, start, end, keeps }) => `${kind}${keeps ? "~" : ""} ${line.slice(start, end)}`);
const urls = (line: string) => marksIn(line).flatMap(({ kind, url }) => (kind === "address" ? url! : []));

describe("marks in a line", () => {
  it("are what a person writes them for", () => {
    expect(read("this is **very important**, _really_ and `npm test`.")).toEqual(["strong very important", "em really", "code npm test"]);
    expect(read("(**a**) “_b c_” *d e*!")).toEqual(["strong a", "em b c", "em d e"]);
    expect(read("**bold with `code` and _more_ in it**")).toEqual(["strong bold with `code` and _more_ in it", "code code", "em more"]);
    expect(read("¿**Qué**? **él**.")).toEqual(["strong Qué", "strong él"]);
  });

  it("are not patterns, names or sums", () => {
    for (const line of ["src/**/*.ts and test/**/*.ts", "**/*.ts **/*.js", "*.ts *.js", "__init__ and __main__", "snake_case_name", "2 * 3 * 4", "a*b*c", "SELECT * FROM a, * b", "/** a comment **/", "****", "** a **", "_ a _", "rm -rf /tmp/*", "**/dist/**", "<b>x</b> &amp;"])
      expect(read(line), line).toEqual([]);
  });

  it("a lone word between stars keeps them: it may be a pattern", () => {
    expect(read("rm *tmp* now")).toEqual(["em~ tmp"]);
    expect(read("*really* good")).toEqual(["em~ really"]);
  });

  it("are not read in code or in an address", () => {
    expect(read("`**a** _b_`")).toEqual(["code **a** _b_"]);
    expect(read("https://a.com/_x_/**y**")).toEqual(["address https://a.com/_x_/**y"]);
    expect(read("**a `b** c`")).toEqual(["code b** c"]);
  });

  it("a line too long to have been written is only letters", () => {
    expect(read(`**a** ${"x".repeat(5000)}`)).toEqual([]);
  });
});

describe("links", () => {
  it("are words with an address of the web", () => {
    expect(marksIn("see [the notes](https://a.com/b) now")).toEqual([{ kind: "link", from: 4, to: 32, start: 5, end: 14, url: "https://a.com/b" }]);
    for (const line of ["[a](b)", "[x](file:///etc)", "[x](javascript:alert(1))", "a[0](1)", "![a](https://a.com/b.png)"]) expect(read(line).filter((one) => one.startsWith("link")), line).toEqual([]);
  });

  it("addresses leave the sentence's marks out", () => {
    expect(urls("see https://example.com/a?b=1 and http://news.example.com.")).toEqual(["https://example.com/a?b=1", "http://news.example.com"]);
    expect(urls("(https://example.com/page), then")).toEqual(["https://example.com/page"]);
    expect(urls("https://en.wikipedia.org/wiki/Crew_(film).")).toEqual(["https://en.wikipedia.org/wiki/Crew_(film)"]);
    expect(urls("run `curl https://example.com` now")).toEqual([]);
    expect(urls("https:// and ftp://example.com")).toEqual([]);
  });

  it("know an address that is alone, to put it on words", () => {
    expect(isAddress("https://a.com/x")).toBe(true);
    for (const words of ["https://a.com x", "a.com", "https://", "https://a.com."]) expect(isAddress(words), words).toBe(false);
  });

  it("read short, with their end", () => {
    const url = `https://example.com/${"a".repeat(80)}/report.pdf`;
    const { from, to } = cutOf(url)!;
    expect(url.slice(0, from) + "…" + url.slice(to)).toHaveLength(53);
    expect(url.slice(to)).toMatch(/report\.pdf$/);
    expect(cutOf("https://example.com")).toBeNull();
  });
});
