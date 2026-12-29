// What a phone's own apps do under a finger, and this one too.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { CDPSession, Locator, Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;
let hand: CDPSession;

before(async () => {
  crew = await launchCrew();
  for (let at = 1; at <= 24; at++) await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: `Trip ${String(at).padStart(2, "0")}`, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  opened = await openPhone(crew);
  phone = opened.page;
  hand = await phone.context().newCDPSession(phone);
  await side().getByRole("button", { name: "Trip 24", exact: true }).waitFor();
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const side = () => phone.getByRole("complementary", { name: "Sidebar" });
const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number, y?: number) => hand.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined || y === undefined ? [] : [{ x, y }] });
const ground = (of: Locator) => of.evaluate((one) => getComputedStyle(one).backgroundColor + getComputedStyle(one).backgroundImage);
const middle = async (of: Locator) => {
  const { x, y, width, height } = (await of.boundingBox())!;
  return [x + width / 2, y + height / 2] as const;
};

test("what a finger is on lights while it is, and not as it scrolls", async () => {
  for (const name of ["Trip 24", "Search", "Settings"]) {
    const one = side().getByRole("button", { name, exact: true });
    const rest = await ground(one);
    const [x, y] = await middle(one);
    await touch("touchStart", x, y);
    await waitFor(async () => (await ground(one)) !== rest, { message: `${name} lights under the finger` });
    await touch("touchMove", x, y + 30);
    await waitFor(async () => (await ground(one)) === rest, { message: `${name} does not as it moves` });
    await touch("touchEnd");
    assert.equal(await phone.locator("[data-held]").count(), 0);
  }
});

test("a tap is seen, and leaves nothing lit", async () => {
  await phone.evaluate(() => {
    const seen = ((window as unknown as { lit: string[] }).lit = []) as string[];
    new MutationObserver((all) => all.forEach(({ target }) => (target as Element).hasAttribute("data-held") && seen.push(target.textContent ?? ""))).observe(document.body, { subtree: true, attributeFilter: ["data-held"] });
  });
  await side().getByRole("button", { name: "Trip 24", exact: true }).tap();
  await phone.locator(".win-main").getByRole("button", { name: "Back", exact: true }).waitFor();
  assert.ok((await phone.evaluate(() => (window as unknown as { lit: string[] }).lit)).some((text) => text.includes("Trip 24")));
  await waitFor(async () => (await phone.locator("[data-held]").count()) === 0, { message: "nothing is lit" });
  await phone.getByRole("button", { name: "Back", exact: true }).tap();
  await side().getByRole("button", { name: "Trip 24", exact: true }).waitFor();
});

test("a tap on the row at the top goes to the start of the page", async () => {
  await side().getByRole("button", { name: "Library", exact: true }).tap();
  const page = phone.locator(".win-main");
  await page.getByRole("button", { name: "Back", exact: true }).waitFor();
  const view = page.getByRole("region").first();
  await view.waitFor();
  await waitFor(async () => (await phone.locator("[data-pass]").count()) === 0, { message: "it has come" });
  // As long as one with much in it.
  await view.evaluate((one) => {
    (one.lastElementChild as HTMLElement).style.paddingBottom = "3000px";
    one.scrollTop = 1200;
  });
  assert.equal(await view.evaluate((one) => one.scrollTop), 1200);
  await phone.touchscreen.tap(195, 26);
  await waitFor(() => view.evaluate((one) => one.scrollTop === 0), { message: "it is at its start" });
  await page.getByRole("button", { name: "Back", exact: true }).tap();
  await side().getByRole("button", { name: "Trip 24", exact: true }).waitFor();
  await waitFor(() => phone.evaluate(() => (history.state as { way: unknown[] }).way.length === 1 && !document.querySelector("[data-pass]")), { message: "the list is in front" });
});

test("it opens on the list as it was left, until the real one is there", async () => {
  await phone.addInitScript(() => {
    addEventListener("DOMContentLoaded", () => ((window as unknown as { last?: string | null }).last = document.getElementById("last-list")?.textContent ?? null));
  });
  // An app of a phone is out of sight before it is closed. The browser of a test no longer has a finger as it loads again.
  await phone.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await phone.reload();
  assert.match((await phone.evaluate(() => (window as unknown as { last?: string | null }).last)) ?? "none", /Trip 24/);
  await waitFor(async () => (await phone.locator("#last-list").count()) === 0, { message: "the real one is in its place" });
  await side().getByRole("button", { name: "Trip 24", exact: true }).tap();
  await phone.locator(".win-main").getByRole("button", { name: "Back", exact: true }).waitFor();
  // Loaded again inside of a chat, it is not over it.
  await phone.reload();
  await phone.locator(".win-main").getByRole("button", { name: "Back", exact: true }).waitFor();
  assert.equal(await phone.evaluate(() => (window as unknown as { last?: string | null }).last), null);
});
