// A phone's list, its first screen: what is pressed there takes a thumb, all of it has one edge, and nothing goes past the screen.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { shotOf } from "./pictures.ts";

const LONG = "A bot whose name goes on well past where any screen ends";
let crew: Crew;
let phone: Phone;

before(async () => {
  crew = await launchCrew();
  for (const name of ["Ada", LONG]) await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  phone = await openPhone(crew);
  await phone.page.locator(`[data-bot][aria-label="${LONG}"]`).waitFor();
});
after(async () => {
  await phone?.close();
  await crew?.close();
});

const box = async (of: Locator) => (await of.boundingBox())!;

test("the list is of a phone's size, at 390 and at 320", async () => {
  const { page } = phone;
  const button = (name: string) => page.locator(".win-side").getByRole("button", { name, exact: true });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const name of ["Workspace settings", "Settings", "New"]) {
      const { width: wide, height } = await box(button(name));
      assert.ok(wide >= 44 && height >= 44, `${name} is ${wide} by ${height} at ${width}`);
    }
    const search = await box(button("Search"));
    assert.equal(search.x, 16);
    assert.equal((await box(button("Settings"))).x + 44, width - 16);
    assert.equal((await box(page.locator(".win-first [aria-hidden]").first())).x, 16, "the workspace's picture");
    assert.equal((await box(page.locator('[data-bot][aria-label="Ada"] [data-bot-face]').first())).x, 16, "a bot's face");
    const list = await page.locator(".win-list").evaluate((one) => one.scrollWidth - one.clientWidth);
    assert.equal(list, 0, "it goes to no side");
    const name = await page.locator(`[data-bot][aria-label="${LONG}"] [data-bot-name]`).evaluate((one) => one.scrollWidth > one.clientWidth && getComputedStyle(one).textOverflow);
    assert.equal(name, "ellipsis");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await shotOf(page, "phone-home");
});
