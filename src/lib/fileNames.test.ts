import { expect, it } from "vitest";
import { fileNames } from "./fileNames";

it("says the folder of those that share a name", () => {
  expect(fileNames(["/w/a/index.ts", "", "/w/b/index.ts", "/w/c.ts"])).toEqual(["a/index.ts", "", "b/index.ts", "c.ts"]);
  expect(fileNames(["/w/a.ts", "/w/a.ts"])).toEqual(["a.ts", "a.ts"]);
});
