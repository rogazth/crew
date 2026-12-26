import { expect, it } from "vitest";
import type { ImportedCookie } from "../protocol";
import { importSaid, sitesOf, sourceName } from "./cookies";

const cookie = (host: string, name = "sid"): ImportedCookie => ({ host, name, value: "x", path: "/", secure: true, httpOnly: true, sameSite: "lax" });
const names = (hosts: string[]) => sitesOf(hosts.map((host) => cookie(host))).map(({ site, cookies }) => `${site} ${cookies.length}`);

it("tells the cookies by the site they are of", () => {
  expect(names([".github.com", "gist.github.com", "github.com", "api.gist.github.com"])).toEqual(["github.com 4"]);
  expect(names(["www.example.org", "shop.example.org"])).toEqual(["example.org 1", "shop.example.org 1"]);
  // Two sites under one suffix stay two, and a name that only ends the same is another.
  expect(names(["a.co.uk", ".b.co.uk", "evilgithub.com", "github.com"])).toEqual(["a.co.uk 1", "b.co.uk 1", "evilgithub.com 1", "github.com 1"]);
  expect(names(["localhost", "app.localhost"])).toEqual(["app.localhost 1", "localhost 1"]);
});

it("names a profile as its owner does", () => {
  expect(sourceName({ id: "chrome/Default", browser: "Chrome", profile: "Work" })).toBe("Chrome (Work)");
  expect(importSaid(1, 0)).toBe("Copied the sign-ins of 1 site");
});
