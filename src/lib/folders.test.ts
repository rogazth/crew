import { describe, expect, it } from "vitest";
import { aim, foldersIn, parentOf, stepsTo } from "./folders";

const entry = (name: string) => ({ name, path: `/home/ana/${name}`, repo: false });

describe("what is typed over a folder's list", () => {
  it("finds in the folder", () => {
    expect(aim("/home/ana", "")).toEqual({ folder: "/home/ana", find: "" });
    expect(aim("/home/ana", " sho ")).toEqual({ folder: "/home/ana", find: "sho" });
  });
  it("goes where a path says, and finds its last name there", () => {
    expect(aim("/home/ana", "/srv/www/sh")).toEqual({ folder: "/srv/www", find: "sh" });
    expect(aim("/home/ana", "/srv/www/")).toEqual({ folder: "/srv/www", find: "" });
    expect(aim("/home/ana", "/sr")).toEqual({ folder: "/", find: "sr" });
    expect(aim("/home/ana", "~")).toEqual({ folder: "~", find: "" });
    expect(aim("/home/ana", "~/code/shop")).toEqual({ folder: "~/code", find: "shop" });
  });
  it("goes on from the folder with a path that starts in it", () => {
    expect(aim("/home/ana", "code/sh")).toEqual({ folder: "/home/ana/code", find: "sh" });
    expect(aim("/", "srv/")).toEqual({ folder: "/srv", find: "" });
  });
});

describe("the folders shown", () => {
  const names = (find: string) => foldersIn([".config", "code", "documents", "old-code"].map(entry), find).map((one) => one.name);
  it("leaves the hidden ones out until a dot asks for them", () => {
    expect(names("")).toEqual(["code", "documents", "old-code"]);
    expect(names(".c")).toEqual([".config"]);
  });
  it("puts the one named just so first", () => {
    expect(names("code")).toEqual(["code", "old-code"]);
    expect(names("zz")).toEqual([]);
  });
});

describe("the way to a folder", () => {
  const names = (path: string) => stepsTo(path, "/home/ana").map((step) => step.name);
  it("starts at the home, or at the root outside it", () => {
    expect(names("/home/ana")).toEqual(["Home"]);
    expect(names("/home/ana/code/shop")).toEqual(["Home", "code", "shop"]);
    expect(names("/home/anabel")).toEqual(["/", "home", "anabel"]);
    expect(names("/")).toEqual(["/"]);
    expect(stepsTo("/home/ana/code", "/home/ana").at(-1)).toEqual({ name: "code", path: "/home/ana/code" });
  });
  it("goes up to the root and no further", () => {
    expect(parentOf("/home/ana")).toBe("/home");
    expect(parentOf("/home")).toBe("/");
    expect(parentOf("/")).toBe("/");
  });
});
