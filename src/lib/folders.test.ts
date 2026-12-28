import { describe, expect, it } from "vitest";
import { aim, complete, foldersIn, holdsHome, parentOf, plain, stepsTo } from "./folders";

const entry = (name: string) => ({ name, path: `/home/ana/${name}`, repo: false });

const HOME = "/home/ana";

describe("what is typed over a folder's list", () => {
  it.each([
    // What it finds in the folder.
    ["", HOME, ""],
    [" sho ", HOME, "sho"],
    [".", HOME, "."],
    ["C:\\Users\\ana", HOME, "C:\\Users\\ana"],
    ["~bob", HOME, "~bob"],
    ["-rf", HOME, "-rf"],
    // A path goes to its folder, and finds its last name there.
    ["/srv/www/sh", "/srv/www", "sh"],
    ["/srv/www/", "/srv/www", ""],
    ["/sr", "/", "sr"],
    ["/", "/", ""],
    ["//srv///www//", "/srv/www", ""],
    ["~", HOME, ""],
    ["~/", HOME, ""],
    ["~/code/shop", "/home/ana/code", "shop"],
    ["~/../bo", "/home", "bo"],
    ["/~/x", "/~", "x"],
    ["code/sh", "/home/ana/code", "sh"],
    ["./code/", "/home/ana/code", ""],
    ["~bob/", "/home/ana/~bob", ""],
    ["C:/Users", "/home/ana/C:", "Users"],
    ["a b/ñandú/שלום", "/home/ana/a b/ñandú", "שלום"],
    // Up, and over the root there is only the root.
    ["..", "/home", ""],
    ["../", "/home", ""],
    ["../ana", "/home", "ana"],
    ["../ana/", HOME, ""],
    ["../..", "/", ""],
    ["../".repeat(50), "/", ""],
    ["/../../etc/", "/etc", ""],
    ["code/../../bo", "/home", "bo"],
    ["...", HOME, "..."],
  ])("%j", (typed, folder, find) => {
    expect(aim(HOME, typed, HOME)).toEqual({ folder, find });
  });
  it("goes on from the root", () => {
    expect(aim("/", "srv/", HOME)).toEqual({ folder: "/srv", find: "" });
    expect(aim("/", "..", HOME)).toEqual({ folder: "/", find: "" });
  });
  it("leaves the home for the machine to say while it is not known", () => {
    expect(plain("~/../bo", null)).toBe("~/../bo");
    expect(aim("~", "code/", null)).toEqual({ folder: "~/code", find: "" });
  });
  it.each([
    ["co", "code", "code/"],
    ["/srv/w", "www", "/srv/www/"],
    ["..", "bob", "../bob/"],
    ["~", "code", "~/code/"],
    ["a", "a b", "a b/"],
    ["t", "two\nlines", null],
    ["~", "~", "~/~/"],
    ["x~", "~", null],
  ])("Tab writes the rest of %j", (typed, name, whole) => {
    expect(complete(typed, name)).toBe(whole);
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
  it("tells what holds the home from what is in it or beside it", () => {
    expect(["/", "/home", "/home/ana"].map((path) => holdsHome(path, HOME))).toEqual([true, true, true]);
    expect(["/home/an", "/home/ana/code", "/srv"].map((path) => holdsHome(path, HOME))).toEqual([false, false, false]);
  });
});
