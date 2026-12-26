// Copying from a terminal never interrupts what runs there: not over nothing, and not over a program that took the mouse, whose own
// selection nobody else knows of. What such a program copies itself (OSC 52: tmux, vim) reaches the clipboard, and is said.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { launchCrew, waitFor, withSystemClipboard, type Crew } from "./harness.ts";
import { openTerminal, runLine, wordsOn } from "./terminals.ts";

const COPY = process.platform === "darwin" ? "Meta+c" : "Control+Shift+c";
const SELECT_ALL = process.platform === "darwin" ? "Meta+a" : "Control+Shift+a";
const clipboard = (crew: Crew) => crew.app.evaluate(({ clipboard }) => clipboard.readText());

test("copies what is selected and never interrupts; a program's own copy is said", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const dir = crew.workspaces[0]!.path;
  await openTerminal(crew);
  await withSystemClipboard(async () => {
    await crew.app.evaluate(({ clipboard }) => clipboard.writeText("before"));
    await runLine(crew, "printf '\\033[?1002h\\033[?1006h'; touch started; sleep 2; touch survived");
    await waitFor(() => existsSync(path.join(dir, "started")), { message: "it runs" });
    await crew.window.keyboard.press(COPY);
    await waitFor(() => existsSync(path.join(dir, "survived")), { message: "copying did not interrupt it" });
    assert.equal(await clipboard(crew), "before");

    await runLine(crew, "printf '\\033[?1002l\\033[?1006l\\033]52;c;%s\\a' \"$(printf 'from tmux' | base64)\"");
    await waitFor(async () => (await clipboard(crew)) === "from tmux", { message: "OSC 52 writes the clipboard" });
    await wordsOn(crew).filter({ hasText: "The program copied 9 characters" }).waitFor();
    // It is never read to a program: an answer would be typed in the shell.
    await runLine(crew, "printf '\\033]52;c;?\\a'; touch asked");
    await waitFor(() => existsSync(path.join(dir, "asked")));

    await runLine(crew, "clear; echo to-copy");
    await waitFor(
      async () => {
        await crew.window.keyboard.press(SELECT_ALL);
        await crew.window.keyboard.press(COPY);
        return /^to-copy$/m.test(await clipboard(crew));
      },
      { message: "what is selected is copied" },
    );
    await runLine(crew, "sleep 60");
    await waitFor(async () => (await crew.window.getByRole("tab", { name: "sleep" }).count()) === 1);
    await crew.window.keyboard.press("Control+c");
    await runLine(crew, "touch interrupted");
    await waitFor(() => existsSync(path.join(dir, "interrupted")), { message: "Control C is the program's" });
  });
});
