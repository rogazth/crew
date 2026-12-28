// A terminal is a tab, and its shell lives in crewd: what a person does with the tab, and what is left of the shell.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";
import { answerTo, goTo, openTerminal, pageButton, runLine, sees, tabNamed, tabsAre, tabsOn, terminalOn, wordsOn } from "./terminals.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
});

// Each starts with no terminal open.
beforeEach(async () => {
  while (!(await tabsOn(crew)).startsWith("[New tab]")) {
    await crew.window.getByRole("tablist", { name: "Right side tabs" }).getByRole("tab", { selected: true }).click({ button: "middle" });
    await crew.window.waitForTimeout(300);
    const close = pageButton(crew, "Close");
    if (await close.isVisible()) await close.click();
  }
});

const running = (pid: string) => existsSync(`/proc/${pid}`) || process.platform === "darwin";

test("opens in the workspace's folder, and in the worktree of the chat beside it", async () => {
  const [workspace] = crew.workspaces;
  await openTerminal(crew);
  await tabsAre(crew, "[app]");
  assert.equal(await answerTo(crew, "pwd"), workspace!.path);

  const worktree = path.join(crew.root, "feature-x");
  await crew.git(workspace!.path, "worktree", "add", "--quiet", worktree);
  await crew.request<Session>("session_create", { workspaceId: workspace!.id, kind: "terminal", name: "On a branch", provider: "claude", model: "", description: "", autonomy: "full", worktree });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "On a branch", exact: true }).click();
  await openTerminal(crew);
  await tabsAre(crew, "app [feature-x]");
  assert.equal(await answerTo(crew, "pwd"), worktree);
  await tabNamed(crew, "On a branch", "middle").click({ button: "middle" });
});

test("its tab says what runs, and closing it asks first", async () => {
  await openTerminal(crew);
  const shell = await answerTo(crew, "echo $$");
  await runLine(crew, "sleep 300");
  await tabsAre(crew, "[sleep]");

  await tabNamed(crew, "sleep").click({ button: "middle" });
  await wordsOn(crew).filter({ hasText: "sleep is still running" }).waitFor();
  await crew.window.keyboard.press("Escape");
  await wordsOn(crew).waitFor({ state: "detached" });
  assert.equal(await tabsOn(crew), "[sleep]");
  // The keys are back in it.
  await crew.window.keyboard.press("Control+c");
  await tabsAre(crew, "[app]");

  await runLine(crew, "sleep 300");
  await tabsAre(crew, "[sleep]");
  await tabNamed(crew, "sleep").click({ button: "middle" });
  await pageButton(crew, "Close").click();
  await tabsAre(crew, "[New tab]");
  await waitFor(() => !running(shell) || process.platform === "darwin", { message: "its shell is over" });
});

test("closes at once when nothing runs, and comes back with another shell where it was", async () => {
  await openTerminal(crew);
  const folder = path.join(crew.root, "elsewhere");
  await runLine(crew, `mkdir -p ${folder} && cd ${folder}`);
  await tabsAre(crew, "[elsewhere]");
  const shell = await answerTo(crew, "echo $$");
  await tabNamed(crew, "elsewhere").click({ button: "middle" });
  await tabsAre(crew, "[New tab]");
  await crew.window.keyboard.press(`${MOD}+Shift+T`);
  await tabsAre(crew, "[elsewhere]");
  await goTo(crew);
  assert.equal(await answerTo(crew, "pwd"), folder);
  assert.notEqual(await answerTo(crew, "echo $$"), shell);
});

test("a shell that ends takes its tab, unless it failed", async () => {
  await openTerminal(crew);
  await runLine(crew, "false");
  await runLine(crew, "exit");
  await tabsAre(crew, "[New tab]");
  // Its tab was the right side's last.
  await waitFor(async () => (await crew.window.locator(".win").getAttribute("data-panel")) === "off", { message: "the right side closes" });

  await openTerminal(crew);
  await runLine(crew, "exit 7");
  await wordsOn(crew).filter({ hasText: "Ended with an error (code 7)" }).waitFor();
  await crew.window.keyboard.press("Enter");
  await wordsOn(crew).waitFor({ state: "detached" });
  assert.equal(await answerTo(crew, "echo again"), "again");
});

test("keeps its shell and its screen: another tab, the other side, a reload", async () => {
  await openTerminal(crew);
  await runLine(crew, "echo 'first ''words'");
  const shell = await answerTo(crew, "echo $$");
  await openTerminal(crew);
  await tabsAre(crew, "app [app]");
  assert.notEqual(await answerTo(crew, "echo $$"), shell);
  await tabNamed(crew, "app").first().click();
  await waitFor(() => terminalOn(crew).evaluate((page) => page.contains(document.activeElement)), { message: "it has the keys again" });
  assert.equal(await answerTo(crew, "echo $$"), shell);
  await sees(crew, "first words");

  await tabNamed(crew, "app").first().click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Move to the middle" }).click();
  await tabsAre(crew, "[app]", "middle");
  await goTo(crew, "middle");
  assert.equal(await answerTo(crew, "echo $$"), shell);

  await crew.reload();
  await sees(crew, "first words", "middle");
  await goTo(crew, "middle");
  assert.equal(await answerTo(crew, "echo $$"), shell);
  // What was printed before asks nothing of the shell again.
  assert.equal(await answerTo(crew, "echo clean"), "clean");
  await tabNamed(crew, "app", "middle").click({ button: "middle" });
});

test("those left with no tab are offered by the next one, and brought back", async () => {
  const { window } = crew;
  // What a window keeps can be cleared under it, and its shells run on.
  const forget = async () => {
    await window.evaluate(() => addEventListener("pagehide", () => localStorage.clear()));
    await crew.reload();
  };
  const shells: string[] = [];
  for (const seconds of [301, 302]) {
    await openTerminal(crew);
    shells.push(await answerTo(crew, "echo $$"));
    await runLine(crew, `sleep ${seconds}`);
    await waitFor(async () => (await tabsOn(crew)).endsWith("[sleep]"));
  }
  await forget();
  await openTerminal(crew);
  await wordsOn(crew).filter({ hasText: "2 terminals are still running here" }).waitFor();
  await pageButton(crew, "Open").click();
  await tabsAre(crew, "app [sleep] sleep");
  await goTo(crew);
  await window.keyboard.press("Control+c");
  assert.equal(await answerTo(crew, "echo $$"), shells[0]);

  await forget();
  await openTerminal(crew);
  await wordsOn(crew).filter({ hasText: /terminals? (is|are) still running here/ }).waitFor();
  await pageButton(crew, "Leave them running").click();
  await wordsOn(crew).waitFor({ state: "detached" });
  await openTerminal(crew);
  await window.waitForTimeout(1000);
  assert.equal(await wordsOn(crew).count(), 0);
  assert.ok(shells.every(running));
  for (const pid of shells) process.kill(Number(pid), "SIGKILL");
});
