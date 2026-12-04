import { describe, expect, it } from "vitest";
import { linkRuns } from "./composerLinks";

const urls = (text: string) => linkRuns(text).map((run) => run.url);

describe("linkRuns", () => {
  it("finds every address, where it is", () => {
    const text = "see https://example.com/a?b=1 and http://news.ycombinator.com";
    expect(linkRuns(text)).toEqual([
      { from: 4, to: 29, url: "https://example.com/a?b=1" },
      { from: 34, to: 61, url: "http://news.ycombinator.com" },
    ]);
  });

  it("leaves the sentence's punctuation out", () => {
    expect(urls("go to https://example.com.")).toEqual(["https://example.com"]);
    expect(urls("(https://example.com/page), then")).toEqual(["https://example.com/page"]);
    expect(urls("is it https://example.com/x?!")).toEqual(["https://example.com/x"]);
    expect(urls('"https://example.com/q"')).toEqual(["https://example.com/q"]);
  });

  it("keeps a parenthesis the address opened", () => {
    expect(urls("https://en.wikipedia.org/wiki/Crew_(film).")).toEqual(["https://en.wikipedia.org/wiki/Crew_(film)"]);
  });

  it("is code inside backticks, and nothing without a host", () => {
    expect(urls("run `curl https://example.com` now")).toEqual([]);
    expect(urls("https:// and http://")).toEqual([]);
    expect(urls("ftp://example.com mailto:a@b.co")).toEqual([]);
  });

  it("follows the text as it is edited in the middle of an address", () => {
    expect(urls("https://exa mple.com")).toEqual(["https://exa"]);
    expect(urls("https://example.com/new-path")).toEqual(["https://example.com/new-path"]);
  });
});
