// Terminals by the dozen, and terminals that never stop printing, in the real app.
//
//   npm run e2e -- --stress terminals
//   STRESS_TERMINALS=40 npm run e2e -- --stress terminals
//
// What it says are numbers to read; what it asserts is what may never happen. How soon a key shows is not one of them: the window of a spec
// is hidden and draws no frames. How long a key waits for the window's own thread is.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { launchCrew, waitFor, type Crew } from "../harness.ts";
import { answerTo, goTo, hearPrompts, openTerminal, runLine, tabNamed } from "../terminals.ts";

const COUNT = Number(process.env.STRESS_TERMINALS ?? 20);
let crew: Crew;
let prompt: Awaited<ReturnType<typeof hearPrompts>>;

before(async () => {
  crew = await launchCrew();
  prompt = await hearPrompts(crew);
  await crew.app.context().addInitScript(() => {
    const at = window as unknown as { waits: number[]; contexts: WeakRef<WebGL2RenderingContext>[] };
    at.waits = [];
    at.contexts = [];
    addEventListener("keydown", (event) => at.waits.push(performance.now() - event.timeStamp), true);
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...asked: Parameters<typeof get>) {
      const made = get.apply(this, asked);
      if (asked[0] === "webgl2" && made) at.contexts.push(new WeakRef(made as WebGL2RenderingContext));
      return made;
    } as typeof get;
  });
  await crew.reload();
});

after(async () => {
  await crew?.close();
});

/** How long keys waited to be heard while it was typed. */
async function waits(): Promise<string> {
  await crew.window.evaluate(() => ((window as unknown as { waits: number[] }).waits = []));
  await crew.window.keyboard.type("the quick brown fox jumps over the lazy dog", { delay: 25 });
  const all = (await crew.window.evaluate(() => (window as unknown as { waits: number[] }).waits)).toSorted((a, b) => a - b);
  assert.ok(all.at(Math.floor(all.length * 0.95))! < 50, `keys waited ${all.at(-1)} ms`);
  return `median ${all.at(all.length >> 1)!.toFixed(1)} ms, most ${all.at(-1)!.toFixed(1)} ms`;
}

const lives = () => crew.window.evaluate(() => (window as unknown as { contexts: WeakRef<WebGL2RenderingContext>[] }).contexts.filter((one) => one.deref()?.isContextLost() === false).length);

test(`${COUNT} terminals`, async () => {
  const took: number[] = [];
  for (let at = 0; at < COUNT; at++) {
    await openTerminal(crew);
    took.push(await prompt());
  }
  console.log(`opened in ${took.map(String).join(", ")} ms`);
  assert.ok((await lives()) <= 1, "only the one on screen holds the graphics card");
  const from = Date.now();
  await crew.reload();
  console.log(`a reload finds the open one in ${await prompt(from)} ms`);
  await goTo(crew);
  assert.equal(await answerTo(crew, "echo here"), "here");
});

test("six that never stop", async () => {
  const floods = ["yes", "seq 1 1000000000", "while :; do ls -la --color /usr/bin; done", "yes 'a longer line, of the kind that a build prints'", "while :; do head -c 100000 /dev/urandom | base64; done", "yes six"];
  for (const flood of floods) {
    await openTerminal(crew);
    await runLine(crew, flood);
  }
  await crew.window.waitForTimeout(1_000);
  console.log(`keys, in the one on screen: ${await waits()}`);
  const over = path.join(crew.root, "over");
  const from = Date.now();
  await crew.window.keyboard.press("Control+c");
  await runLine(crew, `touch ${over}`);
  await waitFor(() => existsSync(over), { interval: 5, timeout: 20_000 });
  const took = Date.now() - from;
  console.log(`Control C, and a line after it, in ${took} ms`);
  assert.ok(took < 1_000);
  await tabNamed(crew, "yes").first().waitFor();
});
