// With a mouse everything that shows or lights up under the pointer still does, in a window of any width: dev/hover.ts takes :hover from a
// finger only.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { agentAtWork } from "./agents.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
});

after(async () => {
  await crew?.close();
});

const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const look = (of: Locator) =>
  of.evaluate((one) => {
    const style = getComputedStyle(one);
    return [style.backgroundColor, style.color, style.boxShadow, style.opacity, style.getPropertyValue("--over"), style.getPropertyValue("--out")].join(" | ");
  });
const away = () => crew.window.mouse.move(1, 1);
const opacity = (of: Locator, is: string, message: string) => waitFor(async () => (await of.evaluate((one) => getComputedStyle(one).opacity)) === is, { message });
/** `of` does not look as it did once the pointer is over `over`. */
async function lights(what: string, of: Locator, over = of) {
  await away();
  await crew.window.waitForTimeout(250);
  const rest = await look(of);
  await over.hover();
  await waitFor(async () => (await look(of)) !== rest, { message: `${what} lights under the pointer: ${rest}` });
}
async function shows(what: string, of: Locator, over: Locator) {
  await away();
  await opacity(of, "0", `${what} is not there at rest`);
  await over.hover();
  await opacity(of, "1", `${what} shows under the pointer`);
}

const tabs = () => crew.window.getByRole("tablist", { name: "Tabs", exact: true });
const chat = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const bubble = () => chat().locator(".talk-bubble", { hasText: "Hello there" });
const row = (name: string) => sidebar().getByRole("button", { name, exact: true });

async function around(label: string) {
  await lights(`${label}: a row of the sidebar`, row("Other"));
  await shows(`${label}: the X of a tab`, tabs().getByRole("button", { name: "Close Library" }), tabs().getByRole("tab", { name: "Library", exact: true }));
  await shows(`${label}: when and Copy of a message`, bubble().locator(".talk-actions"), bubble());
  const tipped = chat().locator(".write-send, [data-tip]").first();
  await lights(`${label}: a button of the kit`, chat().getByRole("button", { name: "Add", exact: true }));
  await away();
  const says = (await tipped.getAttribute("data-tip"))!;
  await tipped.hover({ force: true });
  await crew.window.getByText(says, { exact: true }).waitFor();
}

test("in the window as it opens", async () => {
  const workspaceId = crew.workspaces[0]!.id;
  for (const name of ["Other", "Talking"]) await crew.request<Session>("session_create", { workspaceId, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  assert.ok(await crew.window.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches), "the window says it has a mouse");
  await row("Library").click();
  await row("Talking").click();
  await chat().getByRole("textbox").fill("Hello there");
  await chat().getByRole("textbox").press("Enter");
  await bubble().waitFor();
  await around("wide");

  const apps = chat().getByRole("button", { name: "Apps", exact: true });
  await lights("the logos of Apps", apps);
  await apps.click();
  const fan = crew.window.locator(".apps-fan");
  await fan.waitFor();
  await lights("the cards of Apps", fan, crew.window.locator(".apps-menu [aria-haspopup]"));
  await crew.window.keyboard.press("Escape");
});

test("the ⋯ of a card of the Library", async () => {
  const ada = await agentAtWork(crew, { name: "Ada", shown: false });
  const file = `${crew.root}/quote.md`;
  const { writeFile } = await import("node:fs/promises");
  await writeFile(file, "# Quote\n");
  assert.ok((await ada.tool("send_message", { to: "user", text: "Here", files: [file] })).ok);
  await row("Library").click();
  const dots = crew.window.getByRole("button", { name: "More about quote.md" });
  await dots.waitFor({ state: "attached" });
  await shows("the ⋯ of a card", dots, crew.window.locator("[data-files]").getByRole("button", { name: "Open quote.md" }));
});

test("in a window narrower than a phone's cut, with a mouse", async () => {
  await crew.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]!;
    window.setMinimumSize(300, 300);
    window.setContentSize(700, 800);
  });
  await waitFor(() => crew.window.evaluate(() => innerWidth <= 759), { message: "it is narrow" });
  const show = async () => {
    if (!(await row("Talking").isVisible())) await crew.window.keyboard.press(`${MOD}+b`);
    await row("Talking").waitFor();
  };
  await show();
  await row("Talking").click();
  await bubble().waitFor();
  await waitFor(async () => !(await row("Talking").isVisible()), { message: "the sidebar is put away" });
  await show();
  await lights("narrow: a row of the sidebar", row("Other"));
  await crew.window.keyboard.press("Escape");
  await shows("narrow: the X of a tab", tabs().getByRole("button", { name: "Close Library" }), tabs().getByRole("tab", { name: "Library", exact: true }));
  await shows("narrow: when and Copy of a message", bubble().locator(".talk-actions"), bubble());
  await lights("narrow: a button of the kit", chat().getByRole("button", { name: "Add", exact: true }));
});
