import { describe, expect, it } from "vitest";
import type { GithubRepo } from "../../../lib/protocol";
import { githubView, useGithub, type Github } from "./github";

const repo = (fullName: string): GithubRepo => ({ fullName, description: null, private: false, pushedAt: null, url: `https://github.com/${fullName}` });
const answer = (state: string, ...names: string[]) => ({ status: { state, login: null }, repos: names.map(repo), failed: [], truncated: [] });
const view = (over: Partial<Github>) => {
  const { own, more, ...rest } = githubView({ ...useGithub.getInitialState(), ...over });
  return { ...rest, own: own.map((one) => one.fullName), more: more.map((one) => one.fullName) };
};

describe("what there is to pick from", () => {
  const ready = answer("ready", "ana/shop", "ana/notes");

  it("is the person's own, and what GitHub's search adds", () => {
    expect(view({ answer: ready })).toMatchObject({ own: ["ana/shop", "ana/notes"], more: [], searching: false });
    expect(view({ answer: ready, query: "shop" })).toMatchObject({ own: ["ana/shop"], searching: true });
    const found = { query: "shop", repos: [repo("ana/shop"), repo("acme/shop")], failure: null };
    expect(view({ answer: ready, query: "shop ", found })).toMatchObject({ own: ["ana/shop"], more: ["acme/shop"], searching: false });
    expect(view({ answer: ready, query: "note", found })).toMatchObject({ more: [], searching: true });
  });

  it("is a pasted link alone", () => {
    expect(view({ answer: ready, query: "github.com/acme/shop/issues" })).toMatchObject({ link: "https://github.com/acme/shop", own: [] });
  });

  it("takes anything typed as an address when there is no list to search, but not while it may still come", () => {
    expect(view({ answer: answer("signed-out"), query: "acme" }).link).toBe("acme");
    expect(view({ answer: null, reading: true, query: "acme" }).link).toBeNull();
  });
});
