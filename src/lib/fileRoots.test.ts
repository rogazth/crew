import { expect, it } from "vitest";
import { asListed, rootOf, stepsTo } from "./fileRoots";

it("finds the folder a file is listed under", () => {
  const roots = ["/w", "/w/.crew/worktrees/fix"];
  expect(rootOf("/w/a/b.ts", roots)).toBe("/w");
  expect(rootOf("/w/.crew/worktrees/fix/a.ts", roots)).toBe("/w/.crew/worktrees/fix");
  expect(rootOf("/w/.crew/library/a.md", roots)).toBeNull();
  expect(rootOf("/etc/hosts", roots)).toBeNull();
});

it("gives a file of a linked repository the name the workspace has for it", () => {
  const repos = [{ name: "shop", path: "/code/shop" }, { name: "own", path: "/w/own" }, { name: "coming", path: "" }];
  expect(asListed("/code/shop/a.ts", "/w", repos)).toBe("/w/shop/a.ts");
  expect(asListed("/w/own/a.ts", "/w", repos)).toBe("/w/own/a.ts");
  expect(asListed("/code/shopping/a.ts", "/w", repos)).toBe("/code/shopping/a.ts");
  expect(asListed("/code/shop/a.ts", "", repos)).toBe("/code/shop/a.ts");
});

it("says the way to it", () => {
  const names = (...of: Parameters<typeof stepsTo>) => stepsTo(...of).map(({ name }) => name);
  expect(names("/w/a/b/c.ts", "/w", null)).toEqual(["a", "b"]);
  expect(names("/w/c.ts", "/w", null)).toEqual([]);
  expect(names("/home/me/x/c.ts", null, "/home/me")).toEqual(["~", "x"]);
  expect(names("/etc/ssh/c", null, "/home/me")).toEqual(["/", "etc", "ssh"]);
});
