// Looks in a page that was built for what Crew only acts out (src/lib/pretend.ts):
// the phone is over the person's real things, and none of it can be among them.
//
// It trusts neither the guards nor the build: it takes the words that only the
// acted files have, and none can be in what came out.
import { readdirSync, readFileSync } from "node:fs";
import { join, parse } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { isActed } from "../../src/lib/designs.ts";

const src = fileURLToPath(new URL("../../src", import.meta.url));
// Shorter ones are found by chance in the code of others.
const LEAST = 10;

const filesIn = (dir, kind) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && kind.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));

/** What is said in a file, without its comments and its imports. */
export function wordsOf(path, text) {
  const words = new Set();
  const look = (node) => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      const said = node.text.trim();
      // What a build may write in another way is not looked for.
      if (said.length >= LEAST && !/[\n"'`\\$]/.test(said)) words.add(said);
    }
    ts.forEachChild(node, look);
  };
  look(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return words;
}

/** The words of each acted file that nothing else of the app says. */
export function actedWords() {
  const files = filesIn(src, /\.tsx?$/).map((path) => ({ path, text: readFileSync(path, "utf8") }));
  const real = files.filter(({ path }) => !isActed(path) && !/\.test\.tsx?$/.test(path)).map(({ text }) => text).join("\n");
  return new Map(
    files.filter(({ path }) => isActed(path)).map(({ path, text }) => [path.slice(src.length + 1), [...wordsOf(path, text)].filter((word) => !real.includes(word))]),
  );
}

/** Null if the page has nothing acted out, or what it has and from where. */
export function actedIn(page) {
  const built = filesIn(page, /\.(m?js|html)$/).map((path) => readFileSync(path, "utf8")).join("\n");
  const found = [...actedWords()].flatMap(([file, words]) => words.filter((word) => built.includes(word)).map((word) => `${file}: ${word}`));
  // The files that the acted library shows, by the name a build gives them.
  const samples = readdirSync(join(src, "state/samples")).map((name) => parse(name));
  for (const path of filesIn(page, /./))
    for (const sample of samples) if (parse(path).ext === sample.ext && parse(path).name.startsWith(`${sample.name}-`)) found.push(`state/samples/${sample.name}${sample.ext}`);
  return found.length ? `the page has what is only acted out:\n${found.slice(0, 20).join("\n")}` : null;
}
