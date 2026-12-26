// The window over a slow link, or one that freezes and drops: nothing that was decided or runs is lost to it, and what was typed is whole or not there.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { address, inPage, loaded, openPage, over, prepare, serveWeb } from "./browser.ts";
import { launchCrew, waitFor } from "./harness.ts";
import { badLink } from "./link.ts";
import { answerTo, goTo, openTerminal, pageButton, runLine, sees, tabNamed, tabsAre, tabsOn, terminalOn, wordsOn } from "./terminals.ts";

const alive = (pid: string) => existsSync(`/proc/${pid}`);

test("what was decided of other sites is there after a window that could not read it", async (t) => {
  const crew = await prepare(await launchCrew());
  t.after(() => crew.close());
  const web = await serveWeb();
  t.after(() => web.close());
  const link = await badLink(crew);
  t.after(() => link.close());
  const key = "browser:site-permissions";
  const kept = async () => JSON.parse((await crew.request<string | null>("settings_get", { key })) ?? "{}") as Record<string, unknown>;
  const before = { "https://meet.example": { camera: "block" }, "https://b.example": { microphone: "allow" }, [web.origin]: { notifications: "block" } };
  await openPage(crew, `${web.origin}/a`);
  await loaded(crew, `${web.origin}/a`);
  await crew.request("settings_set", { key, value: JSON.stringify(before), scope: "device" });

  link.drop(false);
  await crew.window.reload();
  await crew.window.waitForTimeout(3000);
  link.mend();
  await waitFor(() => inPage(crew, `${web.origin}/a`, "1").catch(() => null), { timeout: 30_000, message: "the page is back" });
  await loaded(crew, `${web.origin}/a`);
  void inPage(crew, web.origin, `navigator.geolocation.getCurrentPosition(() => {}, () => {}); 1`);
  await over(crew).getByRole("button", { name: "Allow" }).click();
  await waitFor(async () => Object.keys((await kept())[web.origin] as object).length === 2, { timeout: 20_000, message: "it is kept" });
  assert.deepEqual(await kept(), { ...before, [web.origin]: { notifications: "block", geolocation: "allow" } });
  // And main goes by what was decided before.
  assert.equal(await inPage(crew, web.origin, `Notification.requestPermission()`), "denied");
  await address(crew).waitFor();
});

test("a terminal closes at once when nothing runs, and asks when something does or nobody can say", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const link = await badLink(crew);
  t.after(() => link.close());
  const close = (name: string) => tabNamed(crew, name).click({ button: "middle" });

  // Most of a second there and back, after a reload: the window knows nothing by itself.
  await openTerminal(crew);
  const first = await answerTo(crew, "echo $$");
  await runLine(crew, "true; sleep 300");
  await crew.window.waitForTimeout(500);
  await crew.reload();
  await terminalOn(crew).waitFor();
  link.slow(400);
  await crew.window.waitForTimeout(1500);
  await tabNamed(crew, await openName(crew)).click({ button: "middle" });
  await wordsOn(crew).filter({ hasText: "Checking what runs" }).waitFor({ timeout: 700 });
  await wordsOn(crew).filter({ hasText: "sleep is still running" }).waitFor();
  assert.ok(alive(first));
  link.slow(0);
  await pageButton(crew, "Close").click();
  await tabsAre(crew, "[New tab]");
  await waitFor(() => !alive(first), { message: "its shell is over" });

  // What the shell sent behind, which nobody sees.
  await openTerminal(crew);
  await runLine(crew, "sleep 300 &");
  await answerTo(crew, "echo behind");
  await close("app");
  await wordsOn(crew).filter({ hasText: "Something is still running" }).waitFor();
  await pageButton(crew, "Close").click();
  await tabsAre(crew, "[New tab]");

  // A shell that only waits, far away: known before it is asked to close.
  link.slow(250);
  // The window hears how far it is every five seconds.
  await crew.window.waitForTimeout(6000);
  await openTerminal(crew);
  const idle = await answerTo(crew, "echo $$");
  await crew.window.waitForTimeout(3500);
  // Counted in the window: a hidden one draws too seldom for Playwright to tell.
  const took = tabNamed(crew, "app").evaluate(
    (tab) =>
      new Promise<number>((done) =>
        addEventListener(
          "pointerup",
          () => {
            const from = performance.now();
            const look = () => (tab.isConnected ? void setTimeout(look, 5) : done(performance.now() - from));
            look();
          },
          { capture: true, once: true },
        ),
      ),
  );
  await close("app");
  const ms = Math.round(await took);
  console.log(`closed in ${ms} ms, at 500 ms there and back`);
  assert.ok(ms < 150, `it took ${ms} ms`);
  await tabsAre(crew, "[New tab]");
  await waitFor(() => !alive(idle), { message: "its shell is over" });
  link.slow(0);

  // Out of reach: it stays until they say, and what runs lives on when the link is back.
  await openTerminal(crew);
  const last = await answerTo(crew, "echo $$");
  await runLine(crew, "true; sleep 300");
  await tabsAre(crew, "[app]").catch(() => {});
  link.drop(false);
  await wordsOn(crew).first().waitFor();
  await tabNamed(crew, await openName(crew)).click({ button: "middle" });
  await wordsOn(crew).filter({ hasText: /still (be )?running/ }).waitFor();
  link.mend();
  await crew.window.waitForTimeout(2000);
  assert.ok(alive(last));
  await crew.window.keyboard.press("Escape");
  assert.match(await tabsOn(crew), /^\[/);
});

const openName = async (crew: Parameters<typeof tabsOn>[0]) => /\[(.+)\]/.exec(await tabsOn(crew))![1]!;

test("a line that lost its middle is not sent, and says so", async (t) => {
  const crew = await launchCrew();
  t.after(() => crew.close());
  const link = await badLink(crew);
  t.after(() => link.close());
  const { keyboard } = crew.window;
  const out = path.join(crew.root, "typed");
  await openTerminal(crew);
  await answerTo(crew, "echo ready");
  // Until the window has drawn that the shell waits, it takes what is typed for something to hide.
  await sees(crew, "ready");
  await crew.window.waitForTimeout(1000);
  await goTo(crew);
  await keyboard.type("echo AAAA");
  await crew.window.waitForTimeout(500);
  link.freeze();
  await keyboard.type("BBBB");
  await crew.window.waitForTimeout(500);
  link.drop();
  await crew.window.waitForTimeout(100);
  await keyboard.type("CCCC");
  link.mend();
  await wordsOn(crew).filter({ hasText: "this may not have arrived: BBBBCCCC" }).waitFor({ timeout: 20_000 }).catch(async (error: Error) => {
    throw new Error(`${error.message}, but "${await wordsOn(crew).allInnerTexts()}"`);
  });
  await crew.window.waitForTimeout(1000);
  await keyboard.type(`DDDD > ${out}`);
  await keyboard.press("Enter");
  await waitFor(() => existsSync(out), { message: "it ran" });
  assert.equal(readFileSync(out, "utf8").trim(), "AAAADDDD");
  await wordsOn(crew).waitFor({ state: "detached", timeout: 8000 });

  // Of a password only that something is missing.
  await runLine(crew, "read -s secret");
  await crew.window.waitForTimeout(500);
  link.freeze();
  await keyboard.type("hunter2");
  await crew.window.waitForTimeout(300);
  link.drop();
  link.mend();
  await wordsOn(crew).filter({ hasText: "what you typed last may not have arrived" }).waitFor({ timeout: 20_000 });
  assert.doesNotMatch(await wordsOn(crew).innerText(), /hunter/);
  await crew.window.waitForTimeout(1000);
  await keyboard.press("Enter");

  // A drop that lost nothing keeps what is typed meanwhile.
  await answerTo(crew, "echo ready");
  await crew.window.waitForTimeout(500);
  link.drop();
  await keyboard.type("echo whole > ");
  await crew.window.waitForTimeout(1500);
  await keyboard.type(`${out}2`);
  await keyboard.press("Enter");
  await waitFor(() => existsSync(`${out}2`), { message: "the whole line ran" });
  assert.equal(readFileSync(`${out}2`, "utf8").trim(), "whole");
});
