// The two editors of a bot's face there are to choose from, in the dialog it is made in and in its settings: gone from one to the other with the face
// as it is, and kept from either. A phone has the first one, as a drawer. Once one is chosen, this is only of that one.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
  await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name: "Ada", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  opened = await openPhone(crew);
});
after(async () => {
  await opened?.close();
  await crew?.close();
});

const sidebar = (page: Page = crew.window) => page.getByRole("complementary", { name: "Sidebar" });
const ada = (page?: Page) => sidebar(page).getByRole("button", { name: /^Ada/ }).first();
const held = () => crew.window.evaluate(() => document.activeElement?.ariaLabel);
const press = (keys: string) => crew.window.keyboard.press(keys);

function editor(name: string, page: Page = crew.window) {
  const dialog = page.getByRole("dialog", { name, exact: true });
  const card = page.getByRole("dialog", { name: "Face", exact: true });
  const drawn = () => dialog.locator("[data-big-face]").first().getAttribute("data-face");
  return {
    dialog,
    card,
    drawn,
    edit: () => dialog.getByRole("button", { name: "Edit face" }).click(),
    pick: (option: string) => page.locator(`[role=radio][aria-label="${option}"]`).click(),
    to: (which: "A" | "B") => page.getByRole("radiogroup", { name: "Preview" }).getByRole("radio", { name: which, exact: true }).click(),
    part: (part: string) => dialog.getByRole("radiogroup", { name: "Part" }).getByRole("radio", { name: part }).click(),
    has: (words: string) => waitFor(async () => (await drawn())?.includes(words), { message: `its face has ${words}` }),
  };
}

for (const name of ["New bot", "Ada, settings"]) {
  test(`${name}: both editors make the same face, one going on from the other`, async () => {
    if (name === "New bot") {
      await sidebar().getByRole("button", { name: "New", exact: true }).click();
      await crew.window.getByRole("menuitem", { name: "New bot" }).click();
    } else {
      await ada().click();
      await crew.window.getByRole("button", { name: "Profile" }).first().click();
    }
    const { dialog, card, drawn, edit, pick, to, part, has } = editor(name);
    await edit();
    await card.waitFor();
    const first = await drawn();
    await pick("Ghost");
    await to("B");
    await card.waitFor({ state: "detached" });
    await has("shape=ghost");
    await part("Color");
    await pick("Honey");
    await has("body=#f5b01c");
    await part("Finish");
    await pick("Flat");
    await has("coat=flat");

    // By Escape it goes back one step, with the keys on what opened it, and not out of the dialog.
    await press("Escape");
    await dialog.getByRole("button", { name: "Edit face" }).waitFor();
    await waitFor(async () => (await held()) === "Edit face", { message: "the keys are back" });
    await has("shape=ghost,coat=flat");
    await edit();
    await waitFor(async () => (await held()) === "Back", { message: "the keys are in the page" });
    await dialog.getByRole("button", { name: "Reset" }).click();
    await waitFor(async () => (await drawn()) === first, { message: "it is the first one again" });

    await pick("Ghost");
    await to("A");
    await card.waitFor();
    await has("shape=ghost");
    await press("Escape");
    await card.waitFor({ state: "detached" });
    if (name === "New bot") {
      await dialog.getByRole("textbox", { name: "Name" }).fill("Bob");
      await dialog.getByRole("button", { name: "Create" }).click();
    } else {
      await press("Escape");
    }
    await dialog.waitFor({ state: "detached" });
    const row = sidebar().getByRole("button", { name: name === "New bot" ? /^Bob/ : /^Ada/ }).first();
    await waitFor(async () => (await row.locator("[data-face]").getAttribute("data-face"))?.includes("shape=ghost"), { message: "it has it in the sidebar" });
  });
}

test("a phone has all of it in a drawer, with the face over it and a thumb's room for each, and no other editor", async () => {
  const phone = opened.page;
  await ada(phone).click();
  await phone.locator(".phone-head button[aria-haspopup]").click();
  await phone.getByRole("menuitem", { name: "Profile" }).click();
  const { card, edit, pick, has } = editor("Ada, settings", phone);
  await edit();
  await card.locator("[data-big-face]").waitFor();
  assert.equal(await phone.getByRole("radiogroup", { name: "Preview" }).count(), 0);
  const small = await card.locator("[role=radio]").evaluateAll((all) => all.map((one) => [one.ariaLabel, one.getBoundingClientRect()] as const).filter(([, { width, height }]) => width < 43.5 || height < 43.5).map(([name]) => name));
  assert.deepEqual(small, []);
  await pick("Droplet");
  await has("shape=droplet");
  await waitFor(async () => (await crew.request<string | null>("state_get", { key: "bot:faces" }))?.includes("shape=droplet"), { message: "its machine keeps it" });
});
