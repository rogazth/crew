import { expect, it } from "vitest";
import { OF_0_13_1 } from "./old";

/** What crewd says it has, from the list its own test keeps whole. */
const source = Object.values(import.meta.glob<string>("../../../crates/crewd/src/methods.rs", { query: "?raw", import: "default", eager: true }))[0]!;
const METHODS = new Set([...source.matchAll(/^ {4}"(\w+)",$/gm)].map((match) => match[1]!));

/** Every method the window asks for by its name. */
const windowSources = import.meta.glob<string>(["../../**/*.{ts,tsx}", "!../../**/*.test.*", "!../../**/*.pretend.ts"], { query: "?raw", import: "default", eager: true });
const asked = new Set(Object.values(windowSources).flatMap((text) => [...text.matchAll(/\b(?:request|ask|askEnv|call)(?:<[^()]*?>)?\(\s*(?:[\w.]+,\s*)?"([a-z0-9]+(?:_[a-z0-9]+)+)"/g)].map((match) => match[1]!)));

/** Acted out until crewd has them, and hidden where nobody acts. */
const NONE_YET = ["library_add", "library_folder_create", "library_folder_delete", "library_folder_move", "path_move", "path_restore", "path_trash", "upload_place"];

it("nothing is asked for that no crewd has, but what is acted out", () => {
  expect(METHODS.size).toBeGreaterThan(200);
  expect(asked.size).toBeGreaterThan(100);
  expect([...asked].filter((method) => !METHODS.has(method) && !OF_0_13_1.has(method)).toSorted()).toEqual(NONE_YET);
});
