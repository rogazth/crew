// crewd restarting, here or on another machine, and a machine that is out of reach for a while: what a terminal says, and that it takes
// keys again.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { addRemote, crewdPid, launchCrew, waitFor } from "./harness.ts";
import { answerTo, goTo, goToMachine, openTerminal, runLine, wordsOn } from "./terminals.ts";

test("a terminal says that Crew restarted, and starts again on a key", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  await openTerminal(crew);
  assert.equal(await answerTo(crew, "echo up"), "up");
  const pid = await crewdPid(crew);
  await crew.window.evaluate(() => Object.assign(window, { old: true }));
  process.kill(pid, "SIGKILL");
  await waitFor(() => crew.window.evaluate(() => !("old" in window)).catch(() => false), { timeout: 30_000, message: "the window comes back" });
  await wordsOn(crew).filter({ hasText: "Ended by a restart" }).waitFor({ timeout: 20_000 });
  await goTo(crew);
  await crew.window.keyboard.press("Enter");
  await wordsOn(crew).waitFor({ state: "detached" });
  assert.equal(await answerTo(crew, "pwd"), crew.workspaces[0]!.path);
});

test("on another machine: one that restarted, and one that was out of reach", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const remote = await addRemote(crew, "devbox", { latencyMs: 1 });
  t.after(() => remote.stop());
  await goToMachine(crew, remote, await crew.makeRepo("api"), "api");
  await openTerminal(crew);
  const shell = await answerTo(crew, "echo $$");
  const off = wordsOn(crew).filter({ hasText: "devbox is off" });

  // Away for a while, it is the same shell, and what it printed meanwhile is there.
  const [go, over] = ["go", "over"].map((name) => path.join(crew.root, name)) as [string, string];
  await runLine(crew, `until [ -e ${go} ]; do sleep 0.1; done; echo meanwhile; touch ${over}`);
  remote.link(false);
  await off.waitFor({ timeout: 30_000 });
  await writeFile(go, "");
  await waitFor(() => existsSync(over), { message: "it went on without this window" });
  remote.link(true);
  await off.waitFor({ state: "detached", timeout: 30_000 });
  assert.equal(await answerTo(crew, "echo $$"), shell);

  // Over while it was away, it is over: another would run what is typed next.
  await runLine(crew, `rm ${go} ${over}; until [ -e ${go} ]; do sleep 0.1; done; touch ${over}; exit 4`);
  await waitFor(() => !existsSync(over));
  remote.link(false);
  await off.waitFor({ timeout: 30_000 });
  await writeFile(go, "");
  await waitFor(() => existsSync(over), { message: "it finished" });
  remote.link(true);
  await wordsOn(crew).filter({ hasText: "Ended with an error (code 4)" }).waitFor({ timeout: 30_000 });
  await crew.window.keyboard.press("Enter");
  assert.equal(await answerTo(crew, "echo again"), "again");

  await remote.stop();
  await off.waitFor({ timeout: 30_000 });
  await remote.start();
});
