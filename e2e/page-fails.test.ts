// A part of the window whose code does not come, or that throws as it is drawn, says so in its own place: the sidebar, the tabs and the other pages
// stay, also after a reload, and "Try again" tries again. Which part fails is up to the spec: it answers for the built files of the window.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

/** What a message could quote of the person's. */
const THEIRS = "Dear Ana, the ledger";

before(async () => {
  crew = await launchCrew();
  await crew.app.evaluate(({ net, protocol }, theirs) => {
    const fails = ((globalThis as { fails?: Record<string, "lost" | "throws"> }).fails = {} as Record<string, "lost" | "throws">);
    protocol.handle("file", (request) => {
      const name = /\/assets\/(\w+)-[^/]*\.js$/.exec(request.url)?.[1];
      const how = name ? fails[name] : undefined;
      if (how === "lost") return Response.error();
      // Whatever it is asked to draw, until the page is told it is mended.
      if (how === "throws") {
        const code = `export default function () { if (!window.mended) throw new Error(${JSON.stringify(theirs)}); return null }`;
        return new Response(code, { headers: { "content-type": "text/javascript" } });
      }
      return net.fetch(request, { bypassCustomProtocolHandlers: true });
    });
  }, THEIRS);
});

after(async () => {
  await crew?.close();
});

const fail = (name: string, how: "lost" | "throws" | null) =>
  crew.app.evaluate((_, [name, how]) => {
    const { fails } = globalThis as unknown as { fails: Record<string, string> };
    if (how) fails[name!] = how;
    else delete fails[name!];
  }, [name, how] as const);
const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const row = (name: string) => sidebar().getByRole("button", { name, exact: true });
const tab = (name: string) => crew.window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab", { name, exact: true });
const open = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const said = (words: string) => crew.window.getByText(words, { exact: true });
const again = () => crew.window.getByRole("button", { name: "Try again", exact: true });

test("a page whose code does not come leaves the rest of the window, also after a reload, and is tried again", async () => {
  await fail("Services", "lost");
  await row("Services").click();
  await said("Could not show this page").waitFor();
  await tab("Services").waitFor();
  await row("Library").click();
  await open().getByRole("heading", { name: "Library", exact: true }).waitFor();

  await row("Services").click();
  await crew.reload();
  await said("Could not show this page").waitFor();
  await tab("Library").waitFor();

  await fail("Services", null);
  await again().click();
  await open().getByRole("heading", { name: "Services", exact: true }).waitFor();
});

test("a page that throws as it is drawn says so, and the trace has none of its words", async () => {
  await row("Library").click();
  await fail("Services", "throws");
  await crew.reload();
  await row("Services").click();
  await said("Could not show this page").waitFor();
  await row("Library").waitFor();
  await tab("Services").waitFor();

  await crew.window.evaluate(() => void Object.assign(window, { mended: true }));
  await again().click();
  await waitFor(async () => (await said("Could not show this page").count()) === 0, { message: "the page is drawn again" });

  const file = path.join(crew.userData, "trace", "app.ndjson");
  await waitFor(async () => (await readFile(file, "utf8").catch(() => "")).includes("window.part_failed"), { message: "the failure is traced" });
  assert.ok(!(await readFile(file, "utf8")).includes(THEIRS), "the message is not in the trace");
  await fail("Services", null);
});

test("what is typed and not saved is still there after Try again loads the window anew", async () => {
  await crew.reload();
  const field = (name: string) => open().getByRole("textbox", { name, exact: true });
  const tried = async () => {
    await fail("Library", "lost");
    await crew.reload();
    await row("Library").click();
    await said("Could not show this page").waitFor();
    await fail("Library", null);
    await again().click();
    await open().getByRole("heading", { name: "Library", exact: true }).waitFor();
  };
  await fail("Library", "lost");
  await crew.reload();
  await row("Services").click();
  await open().getByRole("button", { name: "New service", exact: true }).click();
  await field("Name").fill("My long service");
  await field("Command").fill("npm run something --with many flags");
  await row("Library").click();
  await said("Could not show this page").waitFor();
  await fail("Library", null);
  await again().click();
  await open().getByRole("heading", { name: "Library", exact: true }).waitFor();
  await row("Services").click();
  await waitFor(async () => (await field("Command").inputValue().catch(() => "")) === "npm run something --with many flags", { message: "the command is there" });
  assert.equal(await field("Name").inputValue(), "My long service");

  const bot = await crew.request<{ id: string }>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name: "Planner", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await crew.request("routine_upsert", { id: null, sessionId: bot.id, name: "Digest", enabled: true, prompt: "x", schedule: JSON.stringify({ kind: "daily", hour: 9, minute: 0, days: [] }), nextRunAt: Date.now() + 86_400_000, createdBy: null });
  await row("Routines").click();
  await open().getByRole("button", { name: "Digest", exact: true }).click();
  await field("Name").fill("Every morning");
  await tried();
  await row("Routines").click();
  await waitFor(async () => (await field("Name").inputValue().catch(() => "")) === "Every morning", { message: "the routine is there" });
});

test("a rule and a new workspace being typed are there after the window loads again", async () => {
  await fail("Library", null);
  await sidebar().getByRole("button", { name: "Workspace settings", exact: true }).click();
  await crew.window.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: "Rules", exact: true }).click();
  await crew.window.getByRole("button", { name: "Add rule", exact: true }).click();
  const rule = crew.window.getByRole("textbox", { name: "New rule", exact: true });
  await rule.fill("Commits in English");
  await crew.window.reload();
  await waitFor(async () => (await rule.inputValue().catch(() => "")) === "Commits in English", { message: "the rule is there" });
  await rule.fill("");
  await crew.window.keyboard.press("Escape");
  await crew.window.keyboard.press("Escape");

  await crew.window.getByRole("button", { name: "New", exact: true }).click();
  await crew.window.getByRole("menuitem", { name: "New workspace" }).click();
  const name = crew.window.getByRole("dialog", { name: "New workspace" }).getByRole("textbox").first();
  await name.fill("Thesis");
  await crew.window.reload();
  await waitFor(async () => (await name.inputValue().catch(() => "")) === "Thesis", { message: "the workspace's name is there" });
  await crew.window.keyboard.press("Escape");
  await crew.window.getByRole("dialog", { name: "New workspace" }).waitFor({ state: "detached" });
});

test("search that cannot be shown says so in a corner, and Escape puts it away", async () => {
  await fail("PaletteDialog", "lost");
  await crew.reload();
  await crew.window.keyboard.press(`${MOD}+k`);
  await said("Could not show search").waitFor();
  await row("Library").waitFor();
  await crew.window.keyboard.press("Escape");
  await waitFor(async () => (await said("Could not show search").count()) === 0, { message: "the card is put away" });
  await fail("PaletteDialog", null);
});
