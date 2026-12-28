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
const corner = () => crew.window.getByRole("combobox", { name: "Preview" });
/** How far from each side of what they are in the first and the last picture of a line are. */
const edges = (of: string) =>
  crew.window.evaluate((of) => {
    const card = document.querySelector<HTMLElement>(of)!;
    const seen = [...card.querySelectorAll<HTMLElement>("[role=radio] [data-bot-face]")].map((face) => face.closest("[role=radio]")!.getBoundingClientRect());
    // By its place, which is as wide around each: a picture may be growing under the pointer.
    const around = (seen[0]!.width - card.querySelector<HTMLElement>("[role=radio] [data-bot-face]")!.offsetWidth) / 2;
    const { width } = card.getBoundingClientRect();
    const left = card.getBoundingClientRect().left;
    // It may still be coming, a little smaller.
    const scale = width / card.offsetWidth;
    return [Math.min(...seen.map((at) => at.left)) + around - left, left + width - Math.max(...seen.map((at) => at.right)) + around].map((far) => Math.round(far / scale));
  }, of);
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
  const card = page.getByRole("dialog", { name: "Face", exact: true });
  const drawn = () => dialog.locator("[data-big-face]").first().getAttribute("data-face");
  return {
    dialog,
    card,
    drawn,
    edit: () => dialog.getByRole("button", { name: "Edit face" }).click(),
    pick: (option: string) => page.locator(`[role=radio][aria-label="${option}"]`).click(),
    to: async (which: "A" | "B") => {
      await page.getByRole("combobox", { name: "Preview" }).click();
      // Neither the press nor the list it opens closes what is under it.
      assert.equal(await dialog.count(), 1);
      await page.getByRole("option", { name: which, exact: true }).click();
    },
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
    assert.equal(await corner().count(), 0, "it is there only for an editor");
    await edit();
    await card.waitFor();
    const first = await drawn();
    await corner().click();
    await crew.window.getByRole("option", { name: "A", exact: true }).click();
    await crew.window.getByRole("listbox").waitFor({ state: "detached" });
    assert.ok(await card.isVisible(), "a press in the corner leaves it open");
    assert.deepEqual(await edges("[role=dialog][aria-label=Face]"), [20, 20]);
    await pick("Ghost");
    await to("B");
    await card.waitFor({ state: "detached" });
    await has("shape=ghost");
    assert.deepEqual(await edges("[role=dialog][aria-modal][data-open]"), [20, 20]);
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
    // For a moment they are still in the corner's list.
    await waitFor(() => card.evaluate((it) => it.contains(document.activeElement)), { message: "the keys are in the card" });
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

for (const [where, page] of [["here", () => crew.window], ["on a phone", () => opened.page]] as const) {
  test(`the options come all together ${where}, and change all together`, async () => {
    const phone = page();
    if (where === "here") {
      await ada().click();
      await phone.getByRole("button", { name: "Profile" }).first().click();
    } else {
      await settingsOf(phone);
    }
    await phone.getByRole("button", { name: "Edit face" }).waitFor();
    // Pressed at once: what it has may not be drawn yet.
    const seen = await phone.evaluate(async () => {
      const after = async (selector: string, until: (colors: Set<string>) => boolean) => {
        const states: { blank: number; colors: number }[] = [];
        document.querySelector<HTMLElement>(selector)!.click();
        for (const began = performance.now(); performance.now() - began < 10_000; ) {
          await new Promise(requestAnimationFrame);
          const all = [...document.querySelectorAll<HTMLElement>("[role=radio] [data-bot-face]")];
          if (!all.length || all[0]!.closest(".opacity-0")) continue;
          const pictures = all.map((face) => face.querySelector<HTMLCanvasElement>("canvas[data-shows]"));
          // Each colour is of its own: of the others, those of Shape.
          const shapes = document.querySelectorAll<HTMLElement>("[role=radiogroup][aria-label=Shape] [data-bot-face]");
          const colors = new Set([...shapes].map((face) => /body=(#\w+)/.exec(face.dataset.face!)![1]!));
          states.push({ blank: pictures.filter((picture) => !picture).length, colors: colors.size });
          if (until(colors)) break;
        }
        return { frames: states.length, blank: Math.max(...states.map(({ blank }) => blank)), mixed: Math.max(...states.map(({ colors }) => colors)) };
      };
      return [await after("[aria-label='Edit face']", () => true), await after("[role=radio][aria-label=Teal]", (colors) => colors.has("#12a594"))];
    });
    for (const { frames, blank, mixed } of seen) {
      assert.ok(frames > 0, "they are seen");
      assert.deepEqual({ blank, mixed }, { blank: 0, mixed: 1 });
    }
    await phone.keyboard.press("Escape");
    await phone.getByRole("dialog", { name: "Face", exact: true }).waitFor({ state: "detached" });
    await phone.keyboard.press("Escape");
    await phone.getByRole("dialog").first().waitFor({ state: "detached" });
  });
}

test("a phone has all of it in a drawer, with the face over it and a thumb's room for each, and no other editor", async () => {
  const phone = opened.page;
  await settingsOf(phone);
  const { card, edit, pick, has } = editor("Ada, settings", phone);
  await edit();
  await card.locator("[data-big-face]").waitFor();
  assert.equal(await phone.getByRole("combobox", { name: "Preview" }).count(), 0);
  const small = await card.locator("[role=radio]").evaluateAll((all) => all.map((one) => [one.ariaLabel, one.getBoundingClientRect()] as const).filter(([, { width, height }]) => width < 43.5 || height < 43.5).map(([name]) => name));
  assert.deepEqual(small, []);
  await pick("Droplet");
  await has("shape=droplet");
  await waitFor(async () => (await crew.request<string | null>("state_get", { key: "bot:faces" }))?.includes("shape=droplet"), { message: "its machine keeps it" });
});
