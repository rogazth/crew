import { describe, expect, it } from "vitest";
import type { GithubRepo } from "./protocol";
import { addressIn, asksGithub, besides, failedLine, isAddress, matching, SHOWN } from "./repoFinder";

const repo = (fullName: string, description: string | null = null): GithubRepo => ({
  fullName,
  description,
  private: false,
  pushedAt: null,
  url: `https://github.com/${fullName}`,
});

describe("isAddress", () => {
  it("takes what git can copy from", () => {
    for (const text of ["https://github.com/acme/shop", "git@github.com:acme/shop.git", "ssh://git@host/acme/shop", "file:///tmp/shop", "shop.git", "github.com/acme/shop"])
      expect(isAddress(text), text).toBe(true);
  });
  it("leaves words to search", () => {
    for (const text of ["", "shop", "acme/shop", "my shop", "github.com/acme"]) expect(isAddress(text), text).toBe(false);
  });
});

describe("addressIn", () => {
  it("is the repository of any of its pages on GitHub", () => {
    for (const text of ["github.com/acme/shop", "https://www.github.com/acme/shop/", "https://github.com/acme/shop/tree/main/src?tab=readme"])
      expect(addressIn(text), text).toBe("https://github.com/acme/shop");
  });
  it("leaves any other address as it is", () => {
    for (const text of ["git@github.com:acme/shop.git", "https://gitlab.com/team/group/app", "file:///tmp/shop"]) expect(addressIn(text), text).toBe(text);
  });
});

describe("matching", () => {
  const repos = [repo("acme/website"), repo("ana/shop-notes"), repo("acme/shop", "The store front"), repo("acme/infra", "Terraform for the shop")];

  it("is every repository, in their order, for nothing typed", () => {
    expect(matching(repos, "  ").map((one) => one.fullName)).toEqual(repos.map((one) => one.fullName));
  });
  it("puts a name before a line that says it", () => {
    const names = matching(repos, "shop").map((one) => one.fullName);
    expect(names.slice(0, 2).sort()).toEqual(["acme/shop", "ana/shop-notes"]);
    expect(names.at(-1)).toBe("acme/infra");
    expect(names).not.toContain("acme/website");
  });
  it("draws no more than it can show", () => {
    const many = Array.from({ length: 120 }, (_, at) => repo(`acme/repo-${at}`));
    expect(matching(many, "repo")).toHaveLength(SHOWN);
  });
});

describe("asksGithub", () => {
  it("asks for an owner's repository and when few of the person's own match", () => {
    expect(asksGithub("vercel/next", 40)).toBe(true);
    expect(asksGithub("tailwind", 2)).toBe(true);
  });
  it("doesn't ask for short words, addresses, or what the person's list has plenty of", () => {
    expect(asksGithub("sh", 0)).toBe(false);
    expect(asksGithub("https://github.com/acme/shop", 0)).toBe(false);
    expect(asksGithub("shop", 12)).toBe(false);
  });
  it("always asks when an owner has more repositories than Crew could list", () => {
    expect(asksGithub("shop", 12, true)).toBe(true);
    expect(asksGithub("sh", 0, true)).toBe(false);
  });
});

it("besides leaves out what is drawn already", () => {
  expect(besides([repo("Acme/Shop"), repo("vercel/next.js")], [repo("acme/shop")]).map((one) => one.fullName)).toEqual(["vercel/next.js"]);
});

it("failedLine names the organization, or the list of them, and why in a few words", () => {
  expect(failedLine({ owner: "sso-corp", error: "Resource protected by organization SAML enforcement. You must grant…" })).toBe(
    "Couldn’t list sso-corp: it needs SSO approval",
  );
  expect(failedLine({ owner: "", error: "HTTP 403" })).toBe("Couldn’t list your organizations: you don’t have access");
  expect(failedLine({ owner: "acme", error: "GitHub CLI took too long to answer" })).toBe("Couldn’t list acme: GitHub took too long to answer");
  expect(failedLine({ owner: "acme", error: "something odd" })).toBe("Couldn’t list acme");
});
