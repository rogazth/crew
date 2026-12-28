// Services against the real daemon: one is made and starts, its output comes as it is written, it runs in a worktree beside the main
// folder, says why it failed, and is stopped, changed and deleted.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Process } from "../src/lib/protocol.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
});

const page = (name: string) => crew.window.getByRole("region", { name, exact: true });
const card = (name: string) => crew.window.getByRole("list", { name: "Services" }).getByRole("listitem").filter({ has: crew.window.getByRole("button", { name, exact: true }) });
const output = () => crew.window.getByRole("region", { name: "Output" });
const place = () => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Services", exact: true });
const back = () => crew.window.getByRole("button", { name: "Back to Services" });
const kept = () => crew.request<Process[]>("process_list", { workspaceId: crew.workspaces[0]!.id });
const tab = (side = "Tabs") => crew.window.getByRole("tablist", { name: side, exact: true }).getByRole("tab", { name: "Services" });
const isThere = async (...sides: string[]) => waitFor(async () => (await tab().count()) + (await tab("Right side tabs").count()) === sides.length, { message: `its tab is in ${sides.join() || "no side"}` });
/** Presses a line of its ⋯, on its page or on its card. */
const more = async (name: string, line: string) => {
  await crew.window.getByRole("button", { name: `More for ${name}` }).click();
  await crew.window.getByRole("menuitem", { name: line, exact: true }).click();
};
/** What its ⋯ has, in order; what is off, in brackets. */
const lines = async (name: string) => {
  await crew.window.getByRole("button", { name: `More for ${name}` }).click();
  const menu = crew.window.locator("[role=menu][data-open]");
  await menu.waitFor();
  const all = await menu.locator("[role=menuitem], [role=separator]").evaluateAll((every) => every.map((one) => (one.role === "separator" ? "line" : one.ariaDisabled === "true" ? `(${one.textContent})` : one.textContent)).join(" "));
  await crew.window.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  return all;
};
const says = (text: RegExp) => waitFor(async () => text.test((await output().first().textContent()) ?? ""), { message: `the output says ${text}` });

test("one is made, starts, and shows what it writes as it comes, in its colours", async () => {
  const { window } = crew;
  await place().click();
  await window.getByRole("button", { name: "New service" }).click();
  await window.getByRole("textbox", { name: "Name" }).fill("Site");
  await window.getByRole("textbox", { name: "Command" }).fill(`printf '10%%\\r100%%\\n\\033[31mred\\033[0m port %s\\n' "$PORT"; echo pid $$; i=0; while :; do i=$((i+1)); echo tick $i; sleep 0.2; done`);
  await window.getByRole("textbox", { name: "Environment" }).fill("PORT=3000");
  await window.getByRole("button", { name: "Save", exact: true }).click();
  await page("Site").getByText("Running", { exact: true }).waitFor();
  await says(/^100%\nred port 3000\npid \d+\ntick 1\ntick 2\n/);
  assert.equal(await output().getByText("red", { exact: true }).evaluate((el) => el.className), "text-bad");
  const [site] = await kept();
  assert.deepEqual([site!.env, site!.autoRestart], [{ PORT: "3000" }, true]);
});

test("one that cannot be made says why beside its buttons, and is still a new service", async () => {
  const { window } = crew;
  await back().click();
  await window.getByRole("button", { name: "New service" }).click();
  await window.getByRole("textbox", { name: "Name" }).fill("Site");
  await window.getByRole("textbox", { name: "Command" }).fill("sleep 60");
  await window.getByRole("button", { name: "Save", exact: true }).click();
  const why = page("New service").getByRole("alert").getByText("There is already a service with that name.");
  await why.waitFor();
  assert.ok((await why.boundingBox())!.y > (await window.getByRole("switch", { name: "Automatic restart" }).boundingBox())!.y);
  assert.equal((await kept()).length, 1);
  await back().click();
  await window.getByRole("button", { name: "Discard" }).click();
  await card("Site").getByRole("button", { name: "Site", exact: true }).click();
});

test("with changes not saved it can be stopped, what would run it without them waits, and nothing moves", async () => {
  const { window } = crew;
  const save = window.getByRole("button", { name: "Save", exact: true });
  const where = async () => [await save.boundingBox(), await output().boundingBox()];
  const before = await where();
  assert.ok(await save.isDisabled());
  assert.equal(await window.getByRole("button", { name: "Cancel", exact: true }).count(), 0);
  await window.getByRole("textbox", { name: "Environment" }).fill("PORT=4000");
  await window.getByRole("button", { name: "Cancel", exact: true }).waitFor();
  assert.ok(await save.isEnabled());
  assert.deepEqual(await where(), before);
  assert.ok(await window.getByRole("button", { name: "Stop Site" }).isEnabled());
  assert.equal(await lines("Site"), "(Restart) line Delete");
  await window.getByRole("button", { name: "Cancel", exact: true }).click();
  await window.getByRole("button", { name: "Discard" }).click();
  assert.equal(await window.getByRole("textbox", { name: "Environment" }).inputValue(), "PORT=3000");
  assert.ok(await save.isDisabled());
});

test("a restart starts its output over", async () => {
  await says(/tick 6\n/);
  // Each run says its own process: the new one writes the same ticks, so they tell nothing.
  const pid = async () => /^pid (\d+)$/m.exec((await output().first().textContent()) ?? "")?.[1];
  const old = await pid();
  assert.ok(old);
  await more("Site", "Restart");
  await waitFor(async () => ![undefined, old].includes(await pid()), { message: "the new run's output takes the old one's place" });
  assert.equal((await output().first().textContent())!.match(/^pid /gm)!.length, 1);
});

test("a stop pressed right after a restart is the one that counts", async () => {
  const { window } = crew;
  const where = () => page("Site").getByRole("button", { name: /^(Start|Stop) Site$/ }).boundingBox();
  const up = await where();
  await more("Site", "Restart");
  await window.getByRole("button", { name: "Stop Site" }).click();
  await window.getByRole("button", { name: "Start Site" }).waitFor();
  assert.deepEqual(await where(), up);
  assert.equal(await lines("Site"), "(Restart) line Delete");
  assert.equal((await kept())[0]!.runs[0]!.state, "stopped");
  await window.getByRole("button", { name: "Start Site" }).click();
  await page("Site").getByText("Running", { exact: true }).waitFor();
});

test("one that is paused can go on, start over or stop", async () => {
  const { window } = crew;
  const [site] = await kept();
  await crew.request("process_pause", { workspaceId: site!.workspaceId, id: site!.id });
  await page("Site").getByText("Paused", { exact: true }).waitFor();
  assert.ok(await window.getByRole("button", { name: "Stop Site" }).isEnabled());
  assert.equal(await lines("Site"), "Resume Restart line Delete");
  await more("Site", "Resume");
  await page("Site").getByText("Running", { exact: true }).waitFor();
});

test("it runs in a worktree too, and Stop all stops both", async () => {
  const { window } = crew;
  const [workspace] = crew.workspaces;
  await crew.request("worktree_add", { path: workspace!.branchBase?.path ?? workspace!.path, branch: "payments", workspaceId: workspace!.id });
  await place().click();
  await card("Site").getByRole("button", { name: "Where Site runs" }).click();
  await window.getByRole("button", { name: "Start in payments" }).click();
  await window.getByRole("button", { name: "Stop in payments" }).waitFor();
  await window.keyboard.press("Escape");
  await card("Site").getByText("2 places").waitFor();
  // On its page one output is read at a time, with the buttons of where it runs.
  await card("Site").getByRole("button", { name: "Site", exact: true }).click();
  await window.getByRole("button", { name: "payments", exact: true }).click();
  assert.equal(await output().count(), 1);
  await says(/tick 1\n/);
  await page("Site").getByRole("button", { name: "Restart in payments" }).click();
  await says(/tick 2\n/);
  await window.getByRole("button", { name: "Stop in payments" }).waitFor();
  await more("Site", "Restart all");
  await page("Site").getByText("Running in 2 places").waitFor();
  await back().click();
  await card("Site").getByRole("button", { name: "Stop all Site" }).click();
  await card("Site").getByRole("button", { name: "Start Site" }).waitFor();
  assert.ok((await kept())[0]!.runs.every((run) => run.state === "stopped"));
});

test("a failure is said in words, with its last lines, and a change fixes it", async () => {
  const { window } = crew;
  await card("Site").getByRole("button", { name: "Site", exact: true }).click();
  await window.getByRole("switch", { name: "Automatic restart" }).click();
  await window.getByRole("textbox", { name: "Command" }).fill("echo no such port; exit 3");
  assert.ok(await window.getByRole("button", { name: "Start Site" }).isDisabled());
  await window.getByRole("button", { name: "Save", exact: true }).click();
  await window.getByRole("button", { name: "Start Site" }).click();
  await page("Site").getByText("Ended with an error (code 3)").waitFor();
  await says(/no such port/);
  // What is not running is started: here, and on its card.
  assert.ok(await window.getByRole("button", { name: "Start Site" }).isEnabled());
  assert.equal(await window.getByRole("button", { name: "Stop Site" }).count(), 0);
  await back().click();
  await card("Site").getByRole("button", { name: "Start Site" }).waitFor();
  await card("Site").getByRole("img", { name: "Stopped" }).waitFor();
  assert.equal(await lines("Site"), "(Restart) line Delete");
  await card("Site").getByRole("button", { name: "Site", exact: true }).click();

  await window.getByRole("textbox", { name: "Command" }).fill("echo fine; sleep 60");
  await window.getByRole("button", { name: "Save", exact: true }).click();
  await window.getByRole("button", { name: "Start Site" }).click();
  await page("Site").getByText("Running", { exact: true }).waitFor();
  await says(/^fine\n$/);
});

test("one that falls again and again can be stopped at any time, from its page and from its card", async () => {
  const { window } = crew;
  // Its name turns it too.
  await window.getByText("Automatic restart", { exact: true }).click();
  assert.ok(await window.getByRole("switch", { name: "Automatic restart" }).isChecked());
  await window.getByRole("textbox", { name: "Command" }).fill("echo no luck; exit 1");
  await window.getByRole("button", { name: "Save", exact: true }).click();
  await more("Site", "Restart");
  await page("Site").getByText("Ended with an error (code 1), starting again").waitFor();
  assert.equal(await lines("Site"), "Restart line Delete");
  await window.getByRole("button", { name: "Stop Site" }).click();
  await page("Site").getByText("Stopped", { exact: true }).waitFor();
  await window.getByRole("button", { name: "Start Site" }).click();
  await back().click();
  await waitFor(async () => (await kept())[0]!.runs.some((run) => run.restarts > 0), { message: "it fell and is started again" });
  await card("Site").getByRole("button", { name: "Stop Site" }).click();
  await card("Site").getByRole("button", { name: "Start Site" }).waitFor();
  assert.ok((await kept())[0]!.runs.every((run) => run.state === "stopped"));
  await card("Site").getByRole("button", { name: "Start Site" }).click();
  await card("Site").getByRole("button", { name: "Site", exact: true }).click();
});

test("closed in any way its place opens on its list, and going away is not closing", async () => {
  const { window } = crew;
  const open = async () => {
    await place().click();
    await card("Site").getByRole("button", { name: "Site", exact: true }).click();
    await page("Site").waitFor();
  };
  const onList = async (opens: () => Promise<void>) => {
    await isThere();
    await opens();
    await page("Services").waitFor();
  };
  const menu = async (line: string, on = tab()) => {
    await on.click({ button: "right" });
    await window.getByRole("menuitem", { name: line, exact: true }).click();
  };
  const library = () => window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Library", exact: true });

  // Another tab, the other side, and another workspace.
  await library().click();
  await tab().click();
  await page("Site").waitFor();
  await menu("Move to the right side");
  await isThere("right");
  await page("Site").waitFor();
  await menu("Move to the middle", tab("Right side tabs"));
  await page("Site").waitFor();
  await crew.addWorkspace(await crew.makeRepo("second"), "second");
  // That reloads the window, which starts every place from its list.
  await window.keyboard.press(`${MOD}+2`);
  await open();
  await window.keyboard.press(`${MOD}+3`);
  await page("Site").waitFor({ state: "detached" });
  await window.keyboard.press(`${MOD}+2`);
  await page("Site").waitFor();

  await window.keyboard.press(`${MOD}+w`);
  await onList(() => place().click());
  await open();
  await tab().hover();
  await window.getByRole("button", { name: "Close Services" }).click();
  await onList(() => window.keyboard.press(`${MOD}+Shift+t`));
  await open();
  await tab().click({ button: "middle" });
  await onList(async () => {
    await window.keyboard.press(`${MOD}+k`);
    await window.keyboard.type("Services");
    await window.getByRole("dialog").getByRole("option", { name: /^Services/ }).first().click();
  });
  await open();
  await menu("Close");
  await onList(() => place().click());
  await open();
  await library().click();
  await window.getByRole("tab", { name: "Library" }).click({ button: "right" });
  await window.getByRole("menuitem", { name: "Close others" }).click();
  await onList(() => place().click());
  await open();
  await crew.reload();
  await page("Services").waitFor();
});

test("with something typed, closing asks first: it stays as it was, or goes with it", async () => {
  const { window } = crew;
  await card("Site").getByRole("button", { name: "Site", exact: true }).click();
  await window.getByRole("textbox", { name: "Folder" }).fill("web");
  await window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Library", exact: true }).click();
  await tab().click({ button: "middle" });
  const asks = window.getByRole("dialog", { name: "Discard your changes?" });
  await asks.getByRole("button", { name: "Keep editing" }).click();
  await asks.waitFor({ state: "detached" });
  assert.equal(await window.getByRole("textbox", { name: "Folder" }).inputValue(), "web");
  await window.keyboard.press(`${MOD}+w`);
  await asks.getByRole("button", { name: "Discard" }).click();
  await isThere();
  await place().click();
  await card("Site").getByRole("button", { name: "Site", exact: true }).click();
  assert.equal(await window.getByRole("textbox", { name: "Folder" }).inputValue(), "");

  await back().click();
  await window.getByRole("button", { name: "New service" }).click();
  await window.getByRole("textbox", { name: "Name" }).fill("Other");
  await window.keyboard.press(`${MOD}+w`);
  await window.getByRole("dialog", { name: "Discard this service?" }).getByRole("button", { name: "Discard" }).click();
  await isThere();
  await place().click();
  await page("Services").waitFor();
  assert.equal((await kept()).length, 1);
  await card("Site").getByRole("button", { name: "Site", exact: true }).click();
});

test("it is deleted once asked, though it is up: from its card, or its page with something typed, which nobody asks about after", async () => {
  const { window } = crew;
  const title = page("Site").getByRole("heading", { level: 1 });
  await title.hover();
  assert.equal(await title.getAttribute("title"), null);
  const { workspaceId } = (await kept())[0]!;
  await crew.request("process_create", { workspaceId, name: "Other", command: "sleep 60", env: {}, autoRestart: false });
  await window.getByRole("textbox", { name: "Folder" }).fill("web");
  await more("Site", "Delete");
  await window.getByRole("menuitem", { name: "Cancel" }).click();
  assert.equal((await kept()).length, 2);
  await more("Site", "Delete");
  await window.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await card("Other").waitFor();
  assert.equal((await kept()).length, 1);
  await window.keyboard.press(`${MOD}+w`);
  await isThere();

  await place().click();
  await more("Other", "Delete");
  await window.getByText("Delete Other?").waitFor();
  await window.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await window.getByText("No services yet").waitFor();
  assert.equal((await kept()).length, 0);
});
