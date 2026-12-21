// What the user attached to a message stays an attachment once it is sent: the
// bubble holds the words alone and the picture sits under it, for every
// provider Crew drives a chat over.
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { composerOf, installFakeCodex, installFakeOpencode, launchCrew, newSession, sessionTab, waitFor, type Crew } from "./harness.ts";

// An 8×8 red PNG: what a screenshot on the clipboard is to the composer.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAIAQMAAAD+wSzIAAAABlBMVEX/AAD///9BHTQRAAAAEUlEQVQI12P4z8AARjAGHgBzVwX7VJ6PQgAAAABJRU5ErkJggg==";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
  await installFakeCodex(crew);
  await installFakeOpencode(crew);
});

after(async () => {
  await crew?.close();
});

/** A screenshot pasted into the chat's composer, the way the clipboard hands it over. */
async function pasteImage(): Promise<void> {
  await composerOf(crew).evaluate((field, data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "image.png", { type: "image/png" }));
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, PNG);
}

test("a file in the composer opens in the file viewer, and an image in the image viewer", async () => {
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  await newSession(crew, workspace.id);
  await composerOf(crew).evaluate((field) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["hello"], "notes.txt", { type: "text/plain" }));
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  await pasteImage();
  const image = crew.window.getByRole("button", { name: /^Open .*\.png$/ });
  await image.click();
  const viewer = crew.window.locator(".crew-lightbox");
  await viewer.waitFor();
  await crew.window.keyboard.press("Escape");
  await viewer.waitFor({ state: "detached" });
  const file = crew.window.getByRole("button", { name: /^Open .*\.txt$/ });
  const name = (await file.getAttribute("aria-label"))!.replace(/^Open /, "");
  await file.click();
  // It opens in the file viewer, with what it says.
  const preview = crew.window.getByRole("dialog", { name });
  await preview.getByText("hello").waitFor();
  await crew.window.keyboard.press("Escape");
  await preview.waitFor({ state: "detached" });
});

for (const provider of ["claude", "codex", "opencode"]) {
  test(`a message sent to ${provider} with a picture shows it as an attachment, not a path`, async () => {
    const [workspace] = crew.workspaces;
    assert.ok(workspace);
    await crew.request("settings_set", {
      key: "providers:default", scope: "global",
      value: JSON.stringify({ provider, model: "", effort: "", access: "full" }),
    });
    await crew.reload();
    const session = await newSession(crew, workspace.id);

    await pasteImage();
    const pending = crew.window.getByRole("button", { name: /^Open .*\.png$/ });
    await pending.waitFor();
    const words = `look at these ${provider}`;
    const field = composerOf(crew, session);
    await field.fill(words);
    await field.press("Enter");

    const message = crew.window.locator('[data-message="user"]').filter({ hasText: words });
    const bubble = message.locator("[data-bubble]");
    await bubble.waitFor();
    await waitFor(async () => (await crew.request<{ status: string }>("session_get", { id: session.id })).status !== "working", {
      message: "the turn is over",
    });
    assert.equal((await bubble.innerText()).trim(), words, "the bubble holds the words alone");
    await message.getByRole("button", { name: /^Open .*\.png$/ }).waitFor();
    await crew.window.screenshot({ path: path.join(process.env.E2E_SHOTS ?? crew.root, `sent-${provider}.png`) });
  });
}

test("a message sent while its file uploads waits for it, and the next one waits behind it", async () => {
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  await crew.request("settings_set", {
    key: "providers:default", scope: "global",
    value: JSON.stringify({ provider: "claude", model: "", effort: "", access: "full" }),
  });
  await crew.reload();
  const session = await newSession(crew, workspace.id);
  // Big enough that the send comes before it has landed.
  await composerOf(crew, session).evaluate((field) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(96 * 1024 * 1024)], "report.pdf", { type: "application/pdf" }));
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  const field = composerOf(crew, session);
  await field.fill("first, with the report");
  await field.press("Enter");
  await field.fill("second, after it");
  await field.press("Enter");
  // Both wait at the foot, the composer is free, and the agent has nothing yet.
  const held = crew.window.locator("[data-queued-bubble]");
  await held.filter({ hasText: "first, with the report" }).waitFor();
  await held.filter({ hasText: "second, after it" }).waitFor();
  assert.ok(!(await field.innerText()).includes("second, after it"), "the composer is free");

  // Once the file lands both go, in the order they were sent, the first with the file.
  const first = crew.window.locator('[data-message="user"]').filter({ hasText: "first, with the report" });
  // The same card it had in the composer, without the X.
  await first.locator("[data-file-chip]").filter({ hasText: "PDF" }).getByRole("button", { name: /^Open .*\.pdf$/ }).waitFor({ timeout: 60_000 });
  await crew.window.locator('[data-message="user"]').filter({ hasText: "second, after it" }).waitFor({ timeout: 60_000 });
  const order = await crew.window.locator('[data-message="user"]').allInnerTexts();
  const at = (words: string) => order.findIndex((text) => text.includes(words));
  assert.ok(at("first, with the report") < at("second, after it"), `sent in order: ${JSON.stringify(order)}`);
});


test("closing a chat whose message waits for its file leaves both in the draft", async () => {
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const session = await newSession(crew, workspace.id);
  const field = composerOf(crew, session);
  await field.evaluate((element) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(96 * 1024 * 1024)], "report.pdf", { type: "application/pdf" }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  await field.fill("read the report");
  await field.press("Enter");
  await crew.window.locator("[data-queued-bubble]").filter({ hasText: "read the report" }).waitFor();
  const tab = sessionTab(crew, session);
  await tab.hover();
  await tab.getByRole("button", { name: /^Close/ }).click();
  await tab.waitFor({ state: "detached" });

  // The upload goes on, and lands in what the chat opens with next time.
  await waitFor(
    async () => {
      const raw = await crew.request<string | null>("state_get", { key: `draft:session:${session.id}` });
      const draft = JSON.parse(raw ?? "{}") as { text?: string; files?: unknown[] };
      return draft.text === "read the report" && draft.files?.length === 1;
    },
    { timeout: 60_000, message: "the words and the file are in the draft" },
  );
});
