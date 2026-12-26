// What an agent asks, against the real daemon: a card in the chat, answered with the pointer or the keys, that becomes a row in its place.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { installFakeOpencode, launchCrew, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
  await installFakeOpencode(crew);
});

after(async () => {
  await crew?.close();
});

const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const field = () => page().getByRole("form", { name: "Message" }).locator("textarea");
const card = (title: string | RegExp) => page().getByRole("group", { name: title });
const ends = () => page().locator(".ask-end").allInnerTexts();
/** The rows say what, how it ended and when: without the hour. */
const endsAs = (said: string[]) =>
  waitFor(async () => (await ends()).map((text) => text.replace(/\s*\d+:\d\d [ap]m/, "").replace(/\s+/g, " ").trim()).join() === said.join(), { message: `it ends as ${said.join()}` });

async function ask(name: string, provider: string, text: string) {
  await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider, model: "", description: "", autonomy: "auto", worktree: null });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true }).click();
  await field().fill(text);
  await field().press("Enter");
}

test("a permission is given, in place and as wide, and it goes on", async () => {
  await ask("Allowing", "claude", "ask");
  const asked = card("Run a command");
  await asked.getByText("touch asked").waitFor();
  assert.equal(await page().locator(".talk-work").count(), 0, "it did not run yet");
  const box = await page().locator(".ask").boundingBox();
  await asked.getByRole("button", { name: "Allow", exact: true }).click();
  await endsAs(["Run touch asked Allowed"]);
  await page().getByText("ask allowed").waitFor();
  // The call it is for was written before it was asked, and is not said again.
  assert.equal(await page().locator(".talk-work").count(), 0);
  const row = await page().locator(".ask").boundingBox();
  assert.deepEqual([row?.x, row?.width], [box?.x, box?.width]);
  assert.ok(await field().evaluate((area) => area === document.activeElement), "the keys go to where one writes next");

  await crew.reload();
  await endsAs(["Run touch asked Allowed"]);
});

test("with the focus on the card, Escape denies", async () => {
  await ask("Denying", "claude", "ask");
  await card("Run a command").focus();
  await crew.window.keyboard.press("Escape");
  await endsAs(["Run touch asked Denied"]);
  await page().getByText("ask denied").waitFor();
});

test("a question takes one of its choices or an answer in words, and not both", async () => {
  await ask("Asking", "opencode", "ASKQUESTION now");
  const asked = card(/^Partial refunds/);
  const answer = asked.getByRole("button", { name: "Answer" });
  await answer.waitFor();
  assert.ok(await answer.isDisabled());
  await asked.getByRole("textbox", { name: "Something else" }).fill("ask me later");
  await asked.getByRole("radio", { name: "Allow them" }).click();
  assert.equal(await asked.getByRole("textbox", { name: "Something else" }).inputValue(), "");
  await answer.click();
  await endsAs(["Partial refunds over 90 days: allow them, or keep the 90-day limit? Allow them"]);
  await page().getByText(/answers: .*allow/).waitFor();
});

test("one that is stopped before it is answered says so", async () => {
  await ask("Stopping", "opencode", "ASKQUESTION later");
  await card(/^Partial refunds/).waitFor();
  await page().getByRole("form", { name: "Message" }).getByRole("button", { name: "Stop" }).click();
  await endsAs(["Partial refunds over 90 days: allow them, or keep the 90-day limit? Not answered"]);
});
