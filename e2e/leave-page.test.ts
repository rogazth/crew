// A page with unsaved changes asks before it is left, as a browser does; a
// page an agent drives keeps the agent's rule, and neither closing the tab nor
// quitting asks anything.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { launchCrew, openAddress, servePages, waitFor, type Crew } from "./harness.ts";

/** Stands in for the native dialog: it counts the questions and answers `answer`, 0 to leave and 1 to stay. */
async function stubDialog(crew: Crew, answer: 0 | 1): Promise<void> {
  // Playwright answers a page's dialogs itself unless something listens; main is what is under test.
  crew.app.context().removeAllListeners("dialog");
  crew.app.context().on("dialog", () => {});
  await crew.app.evaluate(({ dialog }, choice) => {
    const state = globalThis as unknown as { asked?: number };
    state.asked ??= 0;
    dialog.showMessageBoxSync = () => {
      state.asked = (state.asked ?? 0) + 1;
      return choice;
    };
  }, answer);
}

const asked = (crew: Crew) => crew.app.evaluate(() => (globalThis as unknown as { asked?: number }).asked ?? 0);

/** The guest showing a URL that ends in `end`, running `code` as the person's own gesture, which `beforeunload` needs. */
function inPage(crew: Crew, end: string, code: string): Promise<unknown> {
  return crew.app.evaluate(
    async ({ webContents }, [suffix, source]) => {
      const guest = webContents.getAllWebContents().find((wc) => wc.getType() === "webview" && wc.getURL().endsWith(suffix!));
      return guest ? guest.executeJavaScript(source!, true) : null;
    },
    [end, code],
  );
}

const urls = (crew: Crew) =>
  crew.app.evaluate(({ webContents }) =>
    webContents.getAllWebContents().filter((wc) => wc.getType() === "webview").map((wc) => wc.getURL()),
  );

const DIRTY = "addEventListener('beforeunload', (e) => e.preventDefault()); true";

test("leaving a page with unsaved changes is asked, and closing its tab or quitting is not", async (t) => {
  const pages = await servePages({ "/form": "Form", "/next": "Next", "/other": "Other" });
  t.after(() => pages.close());
  const crew = await launchCrew();
  // Until the restart below hands the sandbox on; closing a second time does nothing.
  t.after(() => crew.close().catch(() => {}));
  await openAddress(crew, `${pages.origin}/form`);
  await waitFor(async () => (await inPage(crew, "/form", "document.title")) === "Form", { message: "the page loads" });
  await inPage(crew, "/form", DIRTY);

  await stubDialog(crew, 1);
  await inPage(crew, "/form", "location.href = '/next'; true");
  await waitFor(async () => (await asked(crew)) === 1, { message: "the person is asked" });
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual(await urls(crew), [`${pages.origin}/form`], "staying stays on the page");

  await stubDialog(crew, 0);
  await inPage(crew, "/form", "location.href = '/next'; true");
  await waitFor(async () => (await urls(crew))[0] === `${pages.origin}/next`, { message: "leaving leaves" });
  assert.equal(await asked(crew), 2);

  await inPage(crew, "/next", DIRTY);
  await crew.window.locator('[data-tab-strip] [role="tab"][aria-selected="true"]').click();
  await crew.window.keyboard.press("Meta+w");
  await waitFor(async () => (await urls(crew)).length === 0, { message: "the tab closes" });
  assert.equal(await asked(crew), 2, "closing a tab asks nothing");

  await openAddress(crew, `${pages.origin}/other`);
  await waitFor(async () => (await inPage(crew, "/other", "document.title")) === "Other", { message: "the page loads" });
  await inPage(crew, "/other", DIRTY);
  // Quitting and launching again: a question on the way out would be written down.
  const mark = path.join(crew.root, "asked-on-quit");
  await crew.app.evaluate(({ dialog }, file) => {
    dialog.showMessageBoxSync = () => {
      process.getBuiltinModule("node:fs").writeFileSync(file, "");
      return 1;
    };
  }, mark);
  const again = await crew.restart(async () => assert.ok(!existsSync(mark), "quitting asks nothing"));
  t.after(() => again.close());
});

test("a page an agent drives leaves by the agent's rule, without asking the person", async (t) => {
  const pages = await servePages({ "/form": "Form", "/next": "Next" });
  t.after(() => pages.close());
  const crew = await launchCrew();
  t.after(() => crew.close());
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  const tool = (name: string, args: object = {}) =>
    crew.request<{ text?: string }[]>("browser_tool", { workspaceId: workspace.id, tool: name, args });
  await stubDialog(crew, 1);

  const blocks = await waitFor(() => tool("open_tab", { url: `${pages.origin}/form`, browser: "user" }).catch(() => null), {
    timeout: 30_000,
    message: "open_tab reaches the browser host",
  });
  const opened = blocks.map((block) => block.text ?? "").join("\n");
  const tab = /browser:[\w-]+/.exec(opened)?.[0];
  assert.ok(tab, opened);
  await inPage(crew, "/form", DIRTY);
  await tool("browser_navigate", { tab, url: `${pages.origin}/next` });
  await waitFor(async () => (await urls(crew))[0] === `${pages.origin}/next`, { message: "the agent's tab leaves" });
  assert.equal(await asked(crew), 0);
});
