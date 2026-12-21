// A provider's login that lapsed: every chat whose turn it stopped shows the
// card to sign in. The login runs on the machine with no terminal, the card
// following it: the page opens in the browser and the CLI hears its own
// redirect, with no code to paste. A CLI that can't do that falls back to a
// code. Once it is done each of those chats goes on with what it was asked,
// without it being sent again; a chat the login did not stop is left alone.
//
// From Settings › Providers, Grok and Codex sign in the same way, and show a
// code to check on the page where the CLI can't hear the browser.
import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Block } from "../src/lib/blocks.ts";
import type { Session } from "../src/lib/types.ts";
import {
  chatLine,
  installFakeCodex,
  installFakeGrok,
  launchCrew,
  MOD,
  newSession,
  pressChord,
  sendInChat,
  sessionRow,
  storedStatus,
  turnOver,
  waitFor,
  type Crew,
} from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
});

const blocks = async (session: Session) =>
  (await crew.request<{ blocks: Block[] }>("transcript_tail", { sessionId: session.id, limit: 50 })).blocks;
const says = async (session: Session, text: string) => (await blocks(session)).some((block) => block.text === text);
const card = () => crew.window.locator("[data-auth-card]:visible");
const openedPages = async () => (await readFile(path.join(crew.home, "xdg-open.log"), "utf8").catch(() => "")).split("\n").filter(Boolean);
const shot = async (name: string) => {
  if (process.env.E2E_SHOTS) await crew.window.screenshot({ path: path.join(process.env.E2E_SHOTS, `${name}.png`) });
};
/** With E2E_SHOTS set, the window light and dark. */
const shoot = async (name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  for (const scheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme: scheme });
    // The theme fades over; the shot waits for it to land.
    await new Promise((done) => setTimeout(done, 600));
    await crew.window.screenshot({ path: path.join(dir, `${name}-${scheme}.png`) });
  }
  await crew.window.emulateMedia({ colorScheme: null });
};

test("a login picks up every chat it stopped, and leaves the others alone", async () => {
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const fine = await newSession(crew, workspace.id);
  await sendInChat(crew, "all good");
  await chatLine(crew, "Reply 1: all good").waitFor();

  await writeFile(path.join(crew.home, "fake-claude-signed-out"), "");
  const first = await newSession(crew, workspace.id);
  await sendInChat(crew, "fix the build");
  await card().waitFor();
  const second = await newSession(crew, workspace.id);
  await sendInChat(crew, "run the tests");
  await card().waitFor();
  assert.match(await card().innerText(), /Claude is signed out[\s\S]*Sign in to continue/);
  await shot("chat-1-signed-out");

  // The login runs on the machine, with no terminal. The page whose redirect the CLI hears opens in the
  // browser, Reopen opens it again, and no code is asked for. Cancel gives it up.
  const claudePages = async () => (await openedPages()).filter((url) => url.includes("claude.com") && url.includes("localhost%3A54545"));
  await card().getByRole("button", { name: "Sign in" }).click();
  await card().getByText("Finish signing in in your browser").waitFor();
  await waitFor(async () => (await claudePages()).length === 1, { message: "the CLI's page opens" });
  await shoot("chat-claude-waiting");
  await card().getByRole("button", { name: "Reopen" }).click();
  await waitFor(async () => (await claudePages()).length === 2, { message: "Reopen opens the same page" });
  assert.equal(await crew.window.getByRole("dialog").count(), 0, "a code was asked for");
  await card().getByRole("button", { name: "Cancel" }).click();
  await card().getByRole("button", { name: "Sign in" }).waitFor();

  // A CLI that doesn't hand Crew its page: the code it prints one for is the way.
  await writeFile(path.join(crew.home, "fake-claude-no-browser"), "");
  const tabs = crew.window.locator('[data-tab-strip] [role="tab"]');
  const before = await tabs.count();
  await card().getByRole("button", { name: "Sign in" }).click();
  await card().getByText("Finish signing in in your browser").waitFor();
  await waitFor(async () => (await crew.claudeLaunches()).some((launch) => launch.argv.join(" ") === "auth login"), {
    message: "the login runs as `claude auth login`",
  });
  await shot("chat-2-waiting");

  // The page opened again by hand ends on a code to paste: the one dialog.
  const paste = crew.window.getByRole("dialog", { name: "Paste the sign-in code" });
  const field = paste.getByRole("textbox", { name: "Sign-in code" });
  const refused = paste.getByRole("alert");
  const send = async (code: string) => {
    await field.fill(code);
    await paste.getByRole("button", { name: "Send" }).click();
  };
  await card().getByRole("button", { name: "Reopen" }).click();
  await field.waitFor();
  await new Promise((done) => setTimeout(done, 300));
  await shoot("paste-claude-code");

  // A code cut short: the CLI says why and asks again, and the dialog says so in seconds, ready for the next.
  await send("bad");
  await refused.getByText("That doesn't look like the full code.", { exact: false }).waitFor({ timeout: 8_000 });
  assert.equal(await field.isEnabled(), true, "the code can be typed again");
  await shoot("paste-claude-code-refused");

  // Closed and opened again, it is as it was: not stuck checking.
  await paste.getByRole("button", { name: "Close" }).click();
  await paste.waitFor({ state: "detached" });
  await card().getByRole("button", { name: "Reopen" }).click();
  await refused.waitFor();
  assert.equal(await field.isEnabled(), true);
  assert.equal(await field.inputValue(), "bad", "what was typed is kept");

  // Given up on halfway, a new sign-in starts clean.
  await paste.getByRole("button", { name: "Close" }).click();
  await card().getByRole("button", { name: "Cancel" }).click();
  await card().getByRole("button", { name: "Sign in" }).click();
  await card().getByText("Finish signing in in your browser").waitFor();
  await card().getByRole("button", { name: "Reopen" }).click();
  await field.waitFor();
  assert.equal(await field.isEnabled(), true);
  assert.equal(await field.inputValue(), "");
  assert.equal(await refused.count(), 0);

  // A wrong code ends the CLI's login: the card says why, with what it said.
  await send("bad#1");
  await paste.waitFor({ state: "detached" });
  await card().getByText("Couldn't log in: That code wasn't accepted.", { exact: false }).waitFor();
  await shot("chat-3-failed");

  // Again: a code cut short, then the right one.
  await card().getByRole("button", { name: "Try again" }).click();
  await card().getByText("Finish signing in in your browser").waitFor();
  await card().getByRole("button", { name: "Reopen" }).click();
  await send("half");
  await refused.waitFor();
  await send("good#1");
  await paste.waitFor({ state: "detached" });
  assert.equal(await tabs.count(), before, "the sign-in opened a tab");

  for (const [session, asked] of [
    [second, "run the tests"],
    [first, "fix the build"],
  ] as const) {
    await waitFor(async () => (await says(session, "Signed in and picking up where it left off.")) && (await says(session, `Reply 1: ${asked}`)), {
      message: `${asked}: the chat goes on after the login`,
      timeout: 20_000,
    });
    await waitFor(async () => !["working", "starting"].includes((await storedStatus(crew, session.id)) ?? ""), {
      message: `${asked}: the turn ends`,
    });
    const shown = (await blocks(session)).filter((block) => block.role === "user" && !block.hidden).map((block) => block.text);
    assert.deepEqual(shown, [asked], "the message shows once");
  }
  assert.equal(await says(fine, "Signed in and picking up where it left off."), false, "a chat the login did not stop was touched");

  await sessionRow(crew, first).first().click({ force: true });
  await chatLine(crew, "Reply 1: fix the build").waitFor();
  await turnOver(crew);
  assert.equal(await card().count(), 0, "the card stays after the login");
  assert.equal(await chatLine(crew, "fix the build").count(), 1);
  await shot("chat-4-picked-up");
});

test("a Claude chat goes on once the browser sign-in ends, with nothing to paste", async () => {
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  await rm(path.join(crew.home, "fake-claude-no-browser"));
  await rm(path.join(crew.home, "fake-claude-approve"), { force: true });
  await writeFile(path.join(crew.home, "fake-claude-signed-out"), "");
  const session = await newSession(crew, workspace.id);
  await sendInChat(crew, "write the notes");
  await card().waitFor();
  await card().getByRole("button", { name: "Sign in" }).click();
  await card().getByText("Finish signing in in your browser").waitFor();
  await writeFile(path.join(crew.home, "fake-claude-approve"), "");
  await waitFor(async () => (await says(session, "Signed in and picking up where it left off.")) && (await says(session, "Reply 1: write the notes")), {
    message: "the chat goes on after the login",
    timeout: 20_000,
  });
  assert.equal(await crew.window.getByRole("dialog").count(), 0, "the sign-in opened a dialog");
});

test("Grok and Codex sign in from Settings with no terminal", async () => {
  for (const name of ["fake-grok-signed-out", "fake-codex-signed-out"]) await writeFile(path.join(crew.home, name), "");
  await installFakeGrok(crew);
  await installFakeCodex(crew);
  const page = crew.window;
  const tabs = page.locator('[data-tab-strip] [role="tab"]');
  const before = await tabs.count();
  await pressChord(crew, `${MOD}+,`);
  await page.getByRole("button", { name: "Providers", exact: true }).click();
  await page.getByRole("button", { name: "Check updates" }).click();
  const grok = page.locator('[data-setting="provider-grok"]');
  await grok.getByRole("button", { name: "Sign in", exact: true }).click({ timeout: 30_000 });
  await grok.getByText("Finish signing in in your browser").waitFor();
  await shoot("settings-grok-waiting");
  const grokRuns = (await readFile(path.join(crew.home, "fake-grok.log"), "utf8")).split("\n").filter(Boolean);
  assert.ok(grokRuns.some((line) => JSON.parse(line).argv.join(" ") === "login --oauth"), "the login runs as `grok login --oauth`");
  // Grok opens its own page with the code in it; the window does not open a second one.
  assert.ok(!(await openedPages()).some((url) => url.includes("x.ai")), "the window opened Grok's page too");
  await writeFile(path.join(crew.home, "fake-grok-approve"), "");
  await grok.getByText("Signed in", { exact: true }).first().waitFor();
  await waitFor(async () => (await grok.getByRole("button", { name: "Sign in", exact: true }).count()) === 0, {
    message: "Grok's card says it is signed in",
  });

  const codex = page.locator('[data-setting="provider-codex"]');
  await codex.getByRole("button", { name: "Sign in", exact: true }).click({ timeout: 30_000 });
  assert.match(await codex.locator("h3 + span").innerText(), /^- Version\s+0\.172\.0$/, "Codex's card shows its version");
  // Codex's app-server opens nothing: the window opens its page.
  await codex.getByText("Finish signing in in your browser").waitFor();
  await waitFor(async () => (await openedPages()).some((url) => url.includes("auth.openai.com/oauth/authorize")), { message: "Codex's page opens" });
  await shoot("settings-codex-waiting");
  await writeFile(path.join(crew.home, "fake-codex-approve"), "");
  await codex.getByText("Signed in", { exact: true }).first().waitFor();
  await codex.getByText("e2e@crew.invalid (plus)").waitFor({ timeout: 20_000 });

  assert.equal(await tabs.count(), before, "a sign-in opened a tab");
  assert.equal(await page.getByRole("dialog").count(), 0, "a sign-in opened a dialog");
});

test("a Grok sign-in the page turns down says why on its card, and Cancel gives it up", async () => {
  // A Grok with no browser sign-in shows a device code instead.
  await writeFile(path.join(crew.home, "fake-grok-no-oauth"), "");
  await writeFile(path.join(crew.home, "fake-grok-signed-out"), "");
  await rm(path.join(crew.home, "fake-grok-approve"), { force: true });
  await writeFile(path.join(crew.home, "fake-grok-deny"), "");
  const page = crew.window;
  await page.getByRole("button", { name: "Check updates" }).click();
  const grok = page.locator('[data-setting="provider-grok"]');
  await grok.getByRole("button", { name: "Sign in", exact: true }).click({ timeout: 30_000 });
  await grok.getByText("Authorization was denied").waitFor();
  await shot("settings-grok-denied");

  await rm(path.join(crew.home, "fake-grok-deny"));
  await grok.getByRole("button", { name: "Try again" }).click();
  await grok.getByText("FAKE-GROK", { exact: true }).waitFor();
  await grok.getByText("Enter this code on the page if it asks.").waitFor();
  await shoot("settings-grok-code");
  const logins = async () =>
    (await readFile(path.join(crew.home, "fake-grok.log"), "utf8")).split("\n").filter((line) => line.includes('"login"')).length;
  const started = await logins();
  await grok.getByRole("button", { name: "Cancel" }).click();
  await grok.getByText("FAKE-GROK", { exact: true }).waitFor({ state: "detached" });
  // Given up, its login is gone: approving now signs nothing in.
  await new Promise((done) => setTimeout(done, 500));
  await writeFile(path.join(crew.home, "fake-grok-approve"), "");
  await new Promise((done) => setTimeout(done, 1000));
  await page.getByRole("button", { name: "Check updates" }).click();
  await grok.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.equal(await logins(), started);
});

test("a Codex chat's card falls back to a code when its port is taken, and the chat goes on once signed in", async () => {
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  await installFakeCodex(crew);
  await rm(path.join(crew.home, "fake-codex-approve"), { force: true });
  await writeFile(path.join(crew.home, "fake-codex-signed-out"), "");
  await writeFile(path.join(crew.home, "fake-codex-port-busy"), "");
  await crew.request("settings_set", {
    key: "providers:default",
    scope: "global",
    value: JSON.stringify({ provider: "codex", model: "", effort: "", access: "full" }),
  });
  await crew.reload();
  const session = await newSession(crew, workspace.id);
  await sendInChat(crew, "fix the docs");
  await card().waitFor();
  assert.match(await card().innerText(), /Codex is signed out/);

  await card().getByRole("button", { name: "Sign in" }).click();
  await card().getByText("FAKE-CODEX", { exact: true }).waitFor();
  await card().getByText("Enter this code on the page if it asks.").waitFor();
  await shoot("chat-codex-code");
  await waitFor(
    async () => (await readFile(path.join(crew.home, "xdg-open.log"), "utf8").catch(() => "")).includes("https://auth.openai.com/codex/device"),
    { message: "Codex's page opens" },
  );

  await writeFile(path.join(crew.home, "fake-codex-approve"), "");
  await waitFor(async () => (await says(session, "Signed in and picking up where it left off.")) && (await says(session, "Done.")), {
    message: "the chat goes on after the login",
    timeout: 20_000,
  });
  assert.equal(await crew.window.getByRole("dialog").count(), 0, "the sign-in opened a dialog");
});
