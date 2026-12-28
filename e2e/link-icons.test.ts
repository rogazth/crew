// The links of a chat: the icon of their site before them, in what each side said and in what is being written, and over one the card of what its page
// says of itself. What is asked of the web, and what never is, has its own tests by its code; here main answers with what they say.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, messageField, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
const errors: string[] = [];
const TEXT = "Read [the notes](https://notes.example.org/plan?id=7) and [the plain one](https://plain.example.org/a) and [the dev one](http://localhost:9/).";

const log = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }).getByRole("log", { name: "Conversation" });
const link = (name: string) => log().getByRole("link", { name }).last();
const field = () => messageField(crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }));
const card = () => crew.window.locator("#page-over");
const asked = () => crew.app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked);
/** Out of every link. */
const away = () => crew.window.mouse.move(2, 2);

before(async () => {
  crew = await launchCrew();
  crew.window.on("pageerror", (error) => errors.push(error.message));
});
after(async () => {
  await crew?.close();
});

test("main asks nothing of this computer, whatever the window wants", async () => {
  const said = await crew.window.evaluate(async () => {
    const { links } = (window as unknown as { crewHost: { links: { icon(at: string): Promise<unknown>; page(at: string): Promise<unknown> } } }).crewHost;
    return Promise.all([links.icon(location.origin), links.page(location.href), links.icon("http://127.0.0.1"), links.page("file:///etc/passwd")]);
  });
  assert.ok(said.every((one) => one == null), JSON.stringify(said));
});

test("a link has its site's icon on both sides and as it is written, and one with none has nothing", async () => {
  await crew.app.evaluate(({ ipcMain, nativeImage }) => {
    const all: string[] = ((globalThis as unknown as { asked: string[] }).asked = []);
    const picture = (width: number, height: number) => nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, Buffer.from([200, 90, 30, 255])), { width, height }).toDataURL();
    const answer = (channel: string, of: (url: string) => unknown) => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_, url: string) => (all.push(url), of(url)));
    };
    answer("links:icon", (url) => (url.includes("notes") ? picture(32, 32) : null));
    answer("links:page", (url) => (url.includes("notes") ? { title: "The plan <b>of May</b>", description: "What is left to do.", image: picture(600, 315) } : null));
  });
  const { id: workspaceId, path: cwd } = crew.workspaces[0]!;
  const chat = await crew.request<Session>("session_create", { workspaceId, kind: "terminal", name: "Links", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  await crew.window.locator('.win-list button[title="Links"]').click();
  await crew.request("turn_start", { sessionId: chat.id, cwd, text: TEXT, nonce: crypto.randomUUID() });
  await waitFor(async () => (await log().getByRole("link", { name: "the notes" }).count()) === 2, { message: "both sides have it", timeout: 30_000 });
  await waitFor(async () => (await log().locator("a[data-site]").count()) === 2, { message: "both have its icon" });
  assert.deepEqual(await log().locator("a[data-site]").allInnerTexts(), ["the notes", "the notes"]);

  await field().click();
  await crew.window.keyboard.insertText("See https://notes.example.org/plan and https://plain.example.org/a too");
  await waitFor(async () => (await field().locator("[data-site]").count()) === 1, { message: "the one being written has it" });
  assert.deepEqual((await asked()).sort(), ["https://notes.example.org", "https://plain.example.org"], "each site once, by its origin, and no page");
});

test("over a link is what its page says of itself, once it is known, and it goes as the pointer does", async () => {
  await link("the notes").hover();
  await card().waitFor();
  assert.match(await card().innerText(), /notes\.example\.org\s+The plan <b>of May<\/b>\s+What is left to do\./);
  assert.equal(await card().locator("img").count(), 1);
  assert.ok((await asked()).includes("https://notes.example.org/plan?id=7"));
  await away();
  await card().waitFor({ state: "hidden" });

  await link("the plain one").hover();
  await waitFor(async () => (await link("the plain one").getAttribute("title")) !== null, { message: "one that says nothing has where it goes" });
  assert.equal(await card().count(), 0);
  await away();
});

test("the keys bring it too, and Escape takes it away and nothing else", async () => {
  await link("the notes").focus();
  await crew.window.keyboard.press("Shift+Tab");
  await crew.window.keyboard.press("Tab");
  await card().waitFor();
  assert.equal(await link("the notes").getAttribute("aria-describedby"), "page-over");
  await crew.window.keyboard.press("Escape");
  await card().waitFor({ state: "hidden" });
  assert.ok(await link("the notes").evaluate((element) => element === document.activeElement));
});

test("the window opens with the icons it knew, and asks for none", async () => {
  const before = (await asked()).length;
  await crew.reload();
  await waitFor(async () => (await log().locator("a[data-site]").count()) === 2, { message: "they are there" });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal((await asked()).length, before);
  assert.deepEqual(errors, []);
});
