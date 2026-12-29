// A bot's face is made on a page of the dialog it is made in, and of its settings, on a computer and on a phone. Escape comes back to Edit face.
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
/** To the settings of Ada on the phone, from its list or from its chat. */
async function settingsOf(phone: Page) {
  const menu = phone.locator(".phone-head button[aria-haspopup]");
  if (!(await menu.isVisible())) await ada(phone).click();
  await menu.click();
  await phone.getByRole("menuitem", { name: "Profile" }).click();
}
const press = (keys: string) => crew.window.keyboard.press(keys);

function editor(name: string, page: Page = crew.window) {
  const dialog = page.getByRole("dialog", { name, exact: true });
  const drawn = () => dialog.locator("[data-big-face]").first().getAttribute("data-face");
  return {
    dialog,
    drawn,
    edit: () => dialog.getByRole("button", { name: "Edit face" }).click(),
    pick: (option: string) => dialog.locator(`[role=radio][aria-label="${option}"]`).click(),
    part: (part: string) => dialog.getByRole("radiogroup", { name: "Part" }).getByRole("radio", { name: part }).click(),
    has: (words: string) => waitFor(async () => (await drawn())?.includes(words), { message: `its face has ${words}` }),
  };
}

for (const name of ["New bot", "Ada, settings"]) {
  test(`${name}: Edit face opens the page, and the face it makes stays`, async () => {
    if (name === "New bot") {
      await sidebar().getByRole("button", { name: "New", exact: true }).click();
      await crew.window.getByRole("menuitem", { name: "New bot" }).click();
    } else {
      await ada().click();
      await crew.window.getByRole("button", { name: "Profile" }).first().click();
    }
    const { dialog, drawn, edit, pick, part, has } = editor(name);
    await edit();
    await dialog.getByRole("radiogroup", { name: "Part" }).waitFor();
    await dialog.getByRole("button", { name: "Back", exact: true }).waitFor();
    assert.equal(await crew.window.getByRole("combobox", { name: "Preview" }).count(), 0);
    assert.equal(await crew.window.getByRole("dialog", { name: "Face", exact: true }).count(), 0);
    const first = await drawn();
    await pick("Ghost");
    await has("shape=ghost");
    await part("Color");
    await pick("Honey");
    await has("body=#f5b01c");
    await part("Finish");
    await pick("Flat");
    await has("coat=flat");
    await dialog.getByRole("button", { name: "Reset" }).click();
    await waitFor(async () => (await drawn()) === first, { message: "it is the first one again" });
    await part("Shape");
    await pick("Ghost");
    await has("shape=ghost");

    await press("Escape");
    await dialog.getByRole("button", { name: "Edit face" }).waitFor();
    await waitFor(async () => (await held()) === "Edit face", { message: "the keys are back" });
    assert.equal(await dialog.count(), 1);
    await has("shape=ghost");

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

test("on a phone it is the same page", async () => {
  const phone = opened.page;
  await settingsOf(phone);
  const { dialog, edit, pick, part, has } = editor("Ada, settings", phone);
  await edit();
  await dialog.getByRole("radiogroup", { name: "Part" }).waitFor();
  await dialog.getByRole("button", { name: "Back", exact: true }).waitFor();
  assert.equal(await phone.getByRole("combobox", { name: "Preview" }).count(), 0);
  assert.equal(await phone.getByRole("dialog", { name: "Face", exact: true }).count(), 0);
  await pick("Droplet");
  await has("shape=droplet");
  await part("Color");
  await pick("Teal");
  await part("Finish");
  await pick("Plush");
  await has("shape=droplet");
  await has("coat=plush");
  await phone.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Edit face" }).waitFor();
  assert.equal(await dialog.count(), 1);
  await phone.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  // The chat is in front. Back, and the list has the face.
  await phone.goBack();
  await waitFor(async () => (await ada(phone).locator("[data-face]").getAttribute("data-face"))?.includes("shape=droplet"), { message: "it has it in the list" });
  assert.deepEqual(opened.errors, []);
});
