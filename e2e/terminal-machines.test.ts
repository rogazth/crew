// A terminal on another machine: how soon it is there, near and far, and what a window that opens again finds in it.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { addRemote, launchCrew } from "./harness.ts";
import { answerTo, goToMachine, hearPrompts, openTerminal, runLine, sees, tabsAre } from "./terminals.ts";

// A program that draws by difference, as Claude Code does: a whole frame once, and then only what changes, padded so that crewd's
// 256 KB go by in a second. When its window changes size it draws all of it.
const DRAW = String.raw`
let n = 0;
const frame = () => process.stdout.write("\x1b[2J\x1b[H" + "TOP-MARK\r\nMIDDLE-MARK\r\nLAST-MARK\r\nCOUNT " + n + "\r\n");
process.stdout.on("resize", frame);
frame();
setInterval(() => process.stdout.write("\x1b[1A\r\x1b[2KCOUNT " + ++n + "\r\n" + "\x1b[0m".repeat(500)), 5);
`;

/** The shell answers at once, so what is over this is the window's own. */
const SOON = 500;

for (const latencyMs of [0, 60]) {
  test(`is there soon, and as it was after a reload (${latencyMs} ms each way)`, async (t) => {
    const crew = await launchCrew();
    t.after(() => crew.close());
    const prompt = await hearPrompts(crew);
    const remote = await addRemote(crew, "devbox", { latencyMs });
    t.after(() => remote.stop());
    const api = await crew.makeRepo("api");
    await writeFile(path.join(api, "draw.cjs"), DRAW);
    await goToMachine(crew, remote, api, "api");

    for (const which of ["the first", "the second"]) {
      await openTerminal(crew);
      const took = await prompt();
      console.log(`${which}, ${latencyMs} ms away: ${took} ms until its prompt`);
      assert.ok(took < SOON + latencyMs * 2 * 6, `${which} took ${took} ms`);
    }
    assert.equal(await answerTo(crew, "echo $CREW_DATA_DIR; pwd"), `${remote.dataDir}\n${api}`);

    await runLine(crew, "node draw.cjs");
    await tabsAre(crew, "api [node]");
    await sees(crew, "MIDDLE-MARK");
    // Well past what crewd holds.
    await crew.window.waitForTimeout(3_000);
    await crew.reload();
    for (const mark of ["COUNT", "TOP-MARK", "MIDDLE-MARK", "LAST-MARK"]) await sees(crew, mark);
    await tabsAre(crew, "api [node]");
  });
}
