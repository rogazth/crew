// What is pasted or let go over a terminal. Agents' CLIs take pictures by their path: on a machine that is not this one, the file goes
// there first, so the path is one that it can open.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { addRemote, launchCrew, waitFor, withSystemClipboard, type Crew } from "./harness.ts";
import { answerTo, goToMachine, openTerminal, pageButton, runLine, terminalOn, wordsOn } from "./terminals.ts";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");

/** The Edit menu's own, which no made up key press reaches. */
const paste = (crew: Crew) =>
  crew.app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) if (window.webContents.getURL().includes("index.html")) window.webContents.paste();
  });

/** Copies the file whose path is about to be written, and checks that it is the picture. */
async function copies(crew: Crew, out: string, brings: () => Promise<void>, bytes: Buffer) {
  await answerTo(crew, "echo ready");
  await crew.window.keyboard.type("cp ");
  await brings();
  // The path is written once the bytes are there, after what was typed.
  await waitFor(async () => (await terminalOn(crew).locator(".xterm-rows").innerText()).replace(/\s/g, "").includes(out.endsWith("png") ? ".png" : "note.txt"), { message: "its path is written" });
  await crew.window.keyboard.type(` ${out}`);
  await crew.window.keyboard.press("Enter");
  await waitFor(() => existsSync(out), { message: `it is copied to ${out}` }).catch(async (error: Error) => {
    throw new Error(`${error.message}: ${await terminalOn(crew).locator(".xterm-rows").innerText()}`);
  });
  assert.ok(readFileSync(out).subarray(0, 8).equals(bytes.subarray(0, 8)));
}

test("a picture, some files and several lines", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const picture = () =>
    withSystemClipboard(async () => {
      await crew.app.evaluate(({ clipboard, ClipboardItem, nativeImage }) => {
        // As a screenshot sits there: a picture and nothing else.
        const png = nativeImage.createFromBitmap(Buffer.alloc(16, 255), { width: 2, height: 2 }).toPNG();
        return clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(png)], { type: "image/png" }) })]);
      });
      await paste(crew);
      await crew.window.waitForTimeout(500);
    });
  const drop = async () => {
    const data = await crew.window.evaluateHandle(() => {
      const held = new DataTransfer();
      held.items.add(new File(["dropped here"], "it's a note.txt", { type: "text/plain" }));
      return held;
    });
    await terminalOn(crew).dispatchEvent("dragover", { dataTransfer: data });
    await terminalOn(crew).dispatchEvent("drop", { dataTransfer: data });
  };
  await openTerminal(crew);
  await copies(crew, path.join(crew.root, "here.png"), picture, PNG);
  await runLine(crew, "clear");
  await copies(crew, path.join(crew.root, "here.txt"), drop, Buffer.from("dropped here"));

  // A program that takes each line as it lands: it asks. One that marks what is pasted does not run it.
  const out = path.join(crew.root, "lines");
  const lines = async (text: string) =>
    withSystemClipboard(async () => {
      await crew.app.evaluate(({ clipboard }, text) => clipboard.writeText(text), text);
      await paste(crew);
      await crew.window.waitForTimeout(300);
    });
  await runLine(crew, "clear");
  await answerTo(crew, "echo ready");
  await runLine(crew, `cat > ${out}`);
  await crew.window.waitForTimeout(600);
  await lines("one\ntwo\nthree\n");
  await wordsOn(crew).filter({ hasText: "Paste 3 lines?" }).waitFor();
  await pageButton(crew, "Cancel").click();
  await lines("four\nfive\n");
  await wordsOn(crew).filter({ hasText: "Paste 2 lines?" }).waitFor();
  await crew.window.keyboard.press("Enter");
  await crew.window.keyboard.press("Control+d");
  assert.equal(await answerTo(crew, `cat ${out}`), "four\nfive");
  await lines(`touch ${out}-ran\necho hi`);
  await wordsOn(crew).waitFor({ state: "detached" });
  await crew.window.waitForTimeout(300);
  assert.equal(existsSync(`${out}-ran`), false);
  await crew.window.keyboard.press("Control+c");

  // One line runs only when the person says, and hidden characters are not taken without a word.
  await runLine(crew, "dash");
  await crew.window.waitForTimeout(600);
  await lines(`touch ${out}-one\n`);
  await crew.window.waitForTimeout(500);
  assert.equal(existsSync(`${out}-one`), false);
  await crew.window.keyboard.press("Control+c");
  await lines(`touch ${out}-\u200b\u202etwo`);
  await wordsOn(crew).filter({ hasText: "Hidden letters" }).waitFor();
  await pageButton(crew, "Remove").click();
  await crew.window.keyboard.press("Enter");
  await waitFor(() => existsSync(`${out}-two`), { message: "it ran without them" });
  await runLine(crew, "exit");

  const remote = await addRemote(crew, "devbox");
  t.after(() => remote.stop());
  await goToMachine(crew, remote, await crew.makeRepo("api"), "api");
  await openTerminal(crew);
  assert.equal(await answerTo(crew, "echo $CREW_DATA_DIR"), remote.dataDir);
  await copies(crew, path.join(crew.root, "there.png"), picture, PNG);
});
