// The same window on a phone: the compiled page as scripts/phone-host.mjs serves it, in a browser with a small screen and no mouse. One
// goes from the list to a chat and back, writes, sends, answers, and loses nothing when the network goes or another page is published.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { installFakeOpencode, launchCrew, messageField, waitFor, wordsOf, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;

before(async () => {
  crew = await launchCrew();
  await installFakeOpencode(crew);
  const make = (name: string, provider: string) => crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider, model: "", description: "", autonomy: "auto", worktree: null });
  await make("Trips", "claude");
  await make("Refunds", "opencode");
  opened = await openPhone(crew);
  phone = opened.page;
});

after(async () => {
  await opened?.close();
  await crew?.close();
});

const row = (name: string) => phone.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true });
const chat = () => phone.getByRole("tabpanel", { name: "Page", exact: true });
const field = () => messageField(chat());
const send = () => chat().getByRole("button", { name: "Send", exact: true });
const said = (text: string) => chat().locator(".talk").getByText(text, { exact: true });
/** That of the screen in front: as one goes and the other comes, both are seen. */
const back = async () => {
  await phone.locator("button.phone-back:not([inert] *)").filter({ visible: true }).tap();
  await row("Trips").waitFor();
};

test("the list is a screen, and a chat another one over it, that starts with no keyboard", async () => {
  await row("Trips").tap();
  await field().waitFor();
  // Once it has gone to its side.
  await waitFor(() => row("Trips").evaluate((one) => one.getBoundingClientRect().right <= 0 || !one.checkVisibility({ visibilityProperty: true })), { message: "the list is not beside it" });
  assert.ok(await field().evaluate((one) => one !== document.activeElement), "nothing asks for the keyboard");
  assert.ok((await field().evaluate((one) => parseFloat(getComputedStyle(one).fontSize))) >= 16, "Safari does not zoom in on it");
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 390, "nothing goes out of the screen");
});

test("fingers never zoom the page, whatever its viewport says", async () => {
  const page = await phone.context().newPage();
  await page.goto(phone.url());
  await page.locator("[data-phone] .win").waitFor();
  // Safari does not listen to what holds the zoom here.
  const own = await page.evaluate(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!;
    const was = meta.content;
    meta.content = "width=device-width, initial-scale=1";
    return was;
  });
  assert.match(own, /user-scalable=no/);
  const hand = await page.context().newCDPSession(page);
  /** Two fingers that part. */
  const pinch = async () => {
    const at = (apart: number) => [{ x: 195, y: 300 - apart, id: 0 }, { x: 195, y: 300 + apart, id: 1 }];
    await hand.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(20) });
    for (let apart = 30; apart <= 160; apart += 10) await hand.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(apart) });
    await hand.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(400);
    return page.evaluate(() => visualViewport!.scale);
  };
  assert.equal(await pinch(), 1);
  assert.ok(await page.evaluate(() => !document.body.dispatchEvent(new Event("gesturestart", { bubbles: true, cancelable: true }))), "and Safari is told no");
  await page.addStyleTag({ content: "[data-phone], [data-phone] * { touch-action: auto !important }" });
  assert.ok((await pinch()) > 1.2, "the same fingers would zoom where nothing holds them");
  await page.close();
});

test("Return starts a line, and the button sends", async () => {
  await field().tap();
  await phone.keyboard.type("Pack for");
  await phone.keyboard.press("Enter");
  await phone.keyboard.type("the lake");
  assert.equal(await wordsOf(field()), "Pack for\nthe lake");
  await send().tap();
  await chat().locator(".talk").getByText("the lake").first().waitFor();
  await waitFor(async () => (await wordsOf(field())) === "", { message: "the field is empty" });
});

/** Where each thing that is over the window is: nothing floats on a phone, all of it comes up from the foot, as wide as the window. */
const over = () => phone.evaluate(() => [...document.querySelectorAll('.floats:not([data-ending-style]), [role="dialog"][aria-label="Search"]')].filter((one) => one.checkVisibility()).map((one) => {
  const { left, width, bottom } = one.getBoundingClientRect();
  return { left, width, bottom };
}));
/** Opens whatever opens something here, one by one, and closes each with the phone's way back. */
async function openAll(part: string) {
  const opens = phone.locator(`${part} [aria-haspopup]:visible:enabled`);
  const drawer = { left: 0, width: 390, bottom: 844 };
  let seen = 0;
  for (let at = 0; at < (await opens.count()); at++) {
    const name = await opens.nth(at).evaluate((one) => one.ariaLabel ?? one.textContent);
    await opens.nth(at).tap();
    await waitFor(async () => { const all = await over(); return all.length === 1 && JSON.stringify(all[0]) === JSON.stringify(drawer); }, { message: `${name} opens a drawer` });
    await phone.goBack();
    await waitFor(async () => (await over()).length === 0, { message: `${name} is closed by the way back` });
    seen++;
  }
  return seen;
}

test("nothing floats: what a button opens is a drawer, and the way back closes it", async () => {
  assert.ok((await openAll(".win-main")) >= 4, "the title, what is added, the permissions and the model");
  await messageField(chat()).waitFor();
  await back();
  assert.ok((await openAll(".win-side")) >= 2, "the workspaces and what is new");
  await row("Trips").tap();
  await field().waitFor();
});

test("a question is answered with the thumb", async () => {
  await back();
  await row("Refunds").tap();
  await field().tap();
  await phone.keyboard.type("ASKQUESTION now");
  await send().tap();
  const asked = chat().getByRole("group", { name: /^Partial refunds/ });
  await asked.getByRole("radio", { name: "Allow them" }).tap();
  const answer = asked.getByRole("button", { name: "Answer" });
  assert.ok((await answer.boundingBox())!.height >= 44);
  await answer.tap();
  await chat().getByText(/answers: .*allow/).waitFor();
});

test("the way back of the phone goes to the list", async () => {
  await phone.goBack();
  await row("Refunds").waitFor();
  await waitFor(async () => (await row("Refunds").boundingBox())!.x >= 0, { message: "the list is in front" });
});

test("what is sent with no network goes once it is back, and once", async () => {
  await row("Trips").tap();
  await phone.context().setOffline(true);
  await field().tap();
  await phone.keyboard.type("From the tunnel");
  await send().tap();
  await said("From the tunnel").waitFor();
  await phone.context().setOffline(false);
  await waitFor(async () => (await crew.request<{ blocks: unknown[] }>("transcript_tail", { sessionId: await idOf("Trips"), limit: 50 }).then(JSON.stringify)).includes("From the tunnel"), { message: "it got there" });
  await phone.waitForTimeout(1_000);
  assert.equal(await said("From the tunnel").count(), 1);
});

test("a page published meanwhile waits for one to finish, and takes its place with what was written", async () => {
  await field().tap();
  await phone.keyboard.type("Half a thought");
  opened.publish("2");
  const word = () => phone.evaluate(() => document.querySelector<HTMLMetaElement>('meta[name="crew-release"]')!.content);
  /** As the phone does when one leaves it and comes back. */
  const comeBack = () => phone.evaluate(() => void document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  await comeBack();
  await phone.waitForTimeout(1_000);
  assert.equal(await word(), "1", "not while one writes");
  await phone.evaluate(() => (document.activeElement as HTMLElement).blur());
  await comeBack();
  await waitFor(async () => (await word().catch(() => "")) === "2", { message: "the new page is there" });
  await field().waitFor();
  await waitFor(async () => (await wordsOf(field())) === "Half a thought", { message: "with what was written, in the same chat" });
  assert.deepEqual(opened.errors, []);
});

const idOf = async (name: string) => (await crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id })).find((one) => one.name === name)!.id;
