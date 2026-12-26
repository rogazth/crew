// Where a link goes: one in a chat and a service's address open in the window's browser, on the right side, and out with ⌘. An address that is open
// already is gone to.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { html, launchBrowser, loadedPages, serveWeb, strip, stripIs, type Web } from "./browser.ts";
import { externalOpens, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;

before(async () => {
  web = await serveWeb({ "/doc": html("The document"), "/out": html("Out") });
  crew = await launchBrowser();
});

after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const sidebar = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true });
const log = () => crew.window.getByRole("log", { name: "Conversation" });

test("a link in a chat opens beside it, once, and goes out with ⌘", async () => {
  await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Links", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  await sidebar("Links").click();
  const field = crew.window.getByRole("form", { name: "Message" }).locator("textarea");
  await field.fill(`see [the document](${at("/doc")}) and [the other](${at("/out")})`);
  await field.press("Enter");
  const link = (name: string) => log().getByRole("link", { name }).last();
  await link("the document").click();
  await stripIs(crew, "[The document]");
  await waitFor(() => crew.window.evaluate(() => document.activeElement?.tagName === "WEBVIEW"), { message: "the page has the keys" });
  await link("the document").click();
  await stripIs(crew, "[The document]");

  await link("the other").click({ modifiers: [MOD] });
  await waitFor(async () => (await externalOpens(crew)).includes(at("/out")), { message: "it goes to the default browser" });
  assert.equal(await strip(crew), "[The document]");
  assert.equal(await loadedPages(crew), 1);
});

test("a service's address opens beside it, and is offered to a new page", async () => {
  await crew.request("process_create", { workspaceId: crew.workspaces[0]!.id, name: "Site", command: `echo "Local: http://localhost:${web.port}/"; sleep 100`, cwd: "", env: {}, autoRestart: false });
  await sidebar("Services").click();
  const card = crew.window.getByRole("list", { name: "Services" }).getByRole("listitem");
  await card.getByRole("button", { name: "Start Site" }).click();
  await card.getByRole("button", { name: "Site", exact: true }).click();
  await crew.window.getByRole("button", { name: `localhost:${web.port}` }).click();
  await stripIs(crew, "The document [/]");
  await waitFor(() => web.asked.includes("/"), { message: "the service is asked" });

  const right = crew.window.getByRole("complementary", { name: "Right side" });
  await right.getByRole("button", { name: "New tab" }).click();
  await right.getByRole("option", { name: "Browser" }).click();
  await right.getByRole("region", { name: "Running" }).getByRole("button", { name: "Site" }).click();
  await stripIs(crew, "The document / [/]");
});
