// The phone has the designs and nothing that is made up (src/lib/designs.ts).
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";
import { DESIGN_FILES, isActed, isDesign, isLeftOut } from "../../src/lib/designs.ts";
import { actedIn, actedWords } from "./acted.mjs";

const src = fileURLToPath(new URL("../../src", import.meta.url));
const pretends = readdirSync(src, { recursive: true }).filter((path) => /\.pretend\.tsx?$/.test(path));
const read = (path) => readFileSync(join(src, path), "utf8");

let page;
beforeEach(() => void (page = mkdtempSync(join(tmpdir(), "crew-acted-"))));
afterEach(() => rmSync(page, { recursive: true, force: true }));

test("every design that is named is there", () => {
  expect(DESIGN_FILES.filter((file) => !pretends.includes(file))).toEqual([]);
});

test("a build has the files it should", () => {
  const left = (pretend) => pretends.filter((path) => isLeftOut(join(src, path), pretend));
  expect(left("1")).toEqual([]);
  expect(left("designs")).toEqual(pretends.filter((path) => isActed(join(src, path))));
  expect(left("designs").length).toBeGreaterThan(0);
  expect(left("")).toEqual(pretends);
  expect(left(undefined)).toEqual(pretends);
  expect(isLeftOut(join(src, "lib/pretend.ts"), "")).toBe(false);
});

test("a design asks for nothing that is acted out, and answers nothing in the place of crewd", () => {
  for (const file of DESIGN_FILES) {
    const text = read(file);
    const asked = [...text.matchAll(/(?:from |import\()"([^"]+\.pretend)"/g)].map(([, to]) => join(src, file, "..", to));
    expect(asked.filter((to) => !isDesign(`${to}.ts`) && !isDesign(`${to}.tsx`)), file).toEqual([]);
    expect(text, file).not.toMatch(/\bactOut\b|state\/pretending"/);
  }
});

test("what is acted out is found in a page", () => {
  writeFileSync(join(page, "index.js"), 'console.log("Settings")');
  expect(actedIn(page)).toBeNull();
  const [file, [word]] = [...actedWords()].find(([, words]) => words.length > 0);
  writeFileSync(join(page, "late.js"), `const a = ${JSON.stringify(word)};`);
  expect(actedIn(page)).toContain(`${file}: ${word}`);
  rmSync(join(page, "late.js"));
  writeFileSync(join(page, "Contract-Bx81.pdf"), "");
  expect(actedIn(page)).toContain("state/samples/Contract.pdf");
});

test("the data that is made up has words to be found by", () => {
  const words = actedWords();
  for (const file of ["providerAccounts", "providerUse", "librarySamples", "workspaceFolders", "sessionRoutines", "looks", "gitAccounts"])
    expect(words.get(`state/${file}.pretend.ts`)?.length, file).toBeGreaterThan(0);
});
