// A page held to a phone's, a tablet's or any other size: it has that size to itself, is drawn smaller to fit and pressed where it is drawn, is dragged
// and typed to another, and is the same page all along. While an agent has it, its size is left alone.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { agentAtWork, allowAll, holdBar, uidOf } from "./agents.ts";
import { bar, html, inPage, launchBrowser, loaded, openPage, over, panel, serveWeb, stripIs, tabNamed, type Side, type Web } from "./browser.ts";
import { MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;
const at = (path: string) => web.origin + path;

before(async () => {
  web = await serveWeb({ "/page": html("Page", `<button onclick="document.title = 'Pressed at ' + innerWidth">Press</button><input><div style="height:3000px"></div>`), "/other": html("Other") });
  crew = await launchBrowser();
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900));
  await openPage(crew, at("/page"));
  await loaded(crew, at("/page"));
  await inPage(crew, at("/page"), `window.mark = "here"; document.querySelector("input").value = "typed"; scrollTo(0, 700); true`);
});
after(async () => {
  await crew?.close();
  await web?.close();
});

const toggle = (side?: Side) => bar(crew, "Responsive view", side);
const presets = (side?: Side) => panel(crew, side).getByRole("radiogroup", { name: "Preset sizes" });
const preset = (name: string, side?: Side) => presets(side).getByRole("radio", { name });
const field = (name: "Width" | "Height") => panel(crew).getByRole("textbox", { name, exact: true });
const said = async () => `${await field("Width").inputValue()}x${await field("Height").inputValue()}`;
const lit = () => presets().getByRole("radio", { checked: true }).allInnerTexts();
const seen = (path = "/page") => inPage<string>(crew, at(path), "`${innerWidth}x${innerHeight}`");
async function isHeld(size: string, path = "/page") {
  await waitFor(async () => (await seen(path)) === size, { message: `the page is ${size}` }).catch(async (error: Error) => {
    throw new Error(`${error.message}; it is ${await seen(path)}`);
  });
}
/** Where the page is drawn, and its room. */
async function drawn(side: Side = "right") {
  const page = (await over(crew, side).locator("webview").boundingBox())!;
  const room = (await over(crew, side).boundingBox())!;
  return { page, room, scale: page.width / Number((await seen())!.split("x")[0]) };
}
const near = (one: number, two: number, by = 1.5) => Math.abs(one - two) <= by;

test("one press holds it to a phone's size, drawn to fit and in the middle, another to a tablet's or a laptop's, and the next lets it go", async () => {
  const whole = (await seen())!;
  const asked = web.asked.length;
  assert.equal(await toggle().getAttribute("aria-pressed"), "false");
  await toggle().click();
  assert.equal(await toggle().getAttribute("aria-pressed"), "true");
  for (const [name, width, height] of [["Phone", 390, 844], ["Tablet", 820, 1180], ["Laptop", 1280, 800]] as const) {
    await preset(name).click();
    await isHeld(`${width}x${height}`);
    assert.equal(await said(), `${width}x${height}`);
    assert.deepEqual(await lit(), [name]);
    const { page, room, scale } = await drawn();
    assert.ok(scale < 1 && near(page.height / height, scale, 0.01), `${name} keeps its shape: ${JSON.stringify(page)}`);
    assert.ok(near(page.x - room.x, room.x + room.width - page.x - page.width), `${name} is in the middle`);
    assert.ok(page.x >= room.x && page.y >= room.y && page.y + page.height <= room.y + room.height, `all of ${name} is in sight`);
  }
  // It is the same page, with what it had.
  assert.deepEqual(await inPage(crew, at("/page"), `[window.mark, document.querySelector("input").value]`), ["here", "typed"]);
  await inPage(crew, at("/page"), "scrollTo(0, 0)");
  const { x, y } = (await inPage<{ x: number; y: number }>(crew, at("/page"), "(({ x, y }) => ({ x: x + 20, y: y + 10 }))(document.querySelector('button').getBoundingClientRect())"))!;
  const { page, scale } = await drawn();
  await crew.window.mouse.click(page.x + x * scale, page.y + y * scale);
  await stripIs(crew, "[Pressed at 1280]");

  await toggle().click();
  await isHeld(whole);
  assert.equal(await presets().count(), 0);
  assert.equal(await inPage(crew, at("/page"), "window.mark"), "here");
  assert.equal(web.asked.length, asked, "it never loaded again");
});

test("one that fits is not drawn larger", async () => {
  await toggle().click();
  await field("Width").fill("240");
  await field("Height").fill("300");
  await field("Height").press("Enter");
  await isHeld("240x300");
  assert.ok(near((await drawn()).scale, 1, 0.01));
});

test("a size is typed: Enter and leaving the field take it, Escape does not, and it stays within its limits", async () => {
  await field("Width").fill("412");
  assert.equal(await seen(), "240x300", "not while it is typed");
  await field("Width").press("Enter");
  await isHeld("412x300");
  await field("Height").fill("915");
  await field("Width").click();
  await isHeld("412x915");
  assert.deepEqual(await lit(), []);

  await field("Width").fill("777");
  await field("Width").press("Escape");
  assert.equal(await said(), "412x915");
  await field("Height").click();
  assert.equal(await said(), "412x915");
  for (const [typed, is] of [["12", 200], ["99999", 4000], ["", 4000], ["wide", 4000]] as const) {
    await field("Width").fill(typed);
    await field("Width").press("Enter");
    assert.equal(await field("Width").inputValue(), String(is));
  }
  await preset("Phone").click();
  await panel(crew).getByRole("button", { name: "Swap width and height" }).click();
  await isHeld("844x390");
  assert.equal(await said(), "844x390");
});

/** Drags what a page is held by, and answers with where its edge was from the pointer, before and while it is held. */
async function drag(edge: "right" | "bottom" | "corner", by: { x: number; y: number }) {
  // Let go of before, it may still be on its way to fit.
  await over(crew).evaluate((page) => Promise.all(page.getAnimations({ subtree: true }).map(({ finished }) => finished)));
  const handle = (await over(crew).locator(`[data-edge=${edge}]`).boundingBox())!;
  const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  const { mouse } = crew.window;
  const apart = async (x: number, y: number) => {
    const { page } = await drawn();
    return { x: x - page.x - page.width, y: y - page.y - page.height };
  };
  const before = await apart(from.x, from.y);
  await mouse.move(from.x, from.y);
  await mouse.down();
  await mouse.move(from.x + by.x, from.y + by.y, { steps: 12 });
  const held = await apart(from.x + by.x, from.y + by.y);
  const while_ = await said();
  await mouse.up();
  return { before, held, while_ };
}

test("its right side, its foot and its corner follow the pointer, and only its box and its numbers change meanwhile", async () => {
  await preset("Phone").click();
  await isHeld("390x844");
  // What is changed in the window while it is held.
  await crew.window.evaluate(() => {
    const changed = new Set<string>();
    const watch = new MutationObserver((all) => {
      for (const { target, type, attributeName } of all) changed.add(`${type} ${attributeName ?? ""} ${(target as Element).getAttribute("aria-label") ?? (target as Element).className}`);
    });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true });
    Object.assign(window, { changed, watch });
  });
  const right = await drag("right", { x: -30, y: 0 });
  assert.ok(near(right.before.x, right.held.x, 4), JSON.stringify(right));
  const [width, height] = (await said()).split("x").map(Number);
  assert.ok(width! < 340 && height === 844, await said());
  assert.equal(right.while_, await said(), "its numbers were said as it went");
  await isHeld(await said());
  const changed = await crew.window.evaluate(() => {
    const { changed, watch } = window as unknown as { changed: Set<string>; watch: MutationObserver };
    watch.disconnect();
    return [...changed].sort();
  });
  // The preset that was lit no longer is, once.
  const extra = changed.filter((one) => !/^attributes (style pg|(name|type|value) (Width|Height)?|data-through pg-layer)$/.test(one) && !/^attributes \S+ (relative flex h-7|absolute)/.test(one));
  assert.deepEqual(extra, []);

  const foot = await drag("bottom", { x: 0, y: -120 });
  assert.ok(near(foot.before.y, foot.held.y, 4), JSON.stringify(foot));
  assert.ok(near(Number((await said()).split("x")[0]), width!, 0) && Number((await said()).split("x")[1]) < 740, await said());
  await isHeld(await said());

  const corner = await drag("corner", { x: 20, y: 40 });
  assert.ok(near(corner.before.x, corner.held.x, 4) && near(corner.before.y, corner.held.y, 4), JSON.stringify(corner));
  await isHeld(await said());
  // Let go, all of it is in sight again.
  await waitFor(async () => {
    const { page, room } = await drawn();
    return page.y + page.height <= room.y + room.height && page.x + page.width <= room.x + room.width;
  }, { message: "it fits" });

  const was = await said();
  // Its edges move with it while it is made to fit.
  await over(crew).locator(".pg-frame").evaluate((frame) => Promise.all(frame.getAnimations().map(({ finished }) => finished)));
  const handle = (await over(crew).locator("[data-edge=right]").boundingBox())!;
  await crew.window.mouse.move(handle.x + 5, handle.y + 100);
  await crew.window.mouse.down();
  await crew.window.mouse.move(handle.x - 60, handle.y + 100, { steps: 6 });
  assert.notEqual(await said(), was);
  await crew.window.keyboard.press("Escape");
  await crew.window.mouse.up();
  assert.equal(await said(), was, "Escape gives a drag up");
  assert.equal(await inPage(crew, at("/page"), "window.mark"), "here");
});

test("each tab has its own, on either side, and what lies over the page stays in its room", async () => {
  await preset("Phone").click();
  await openPage(crew, at("/other"));
  await loaded(crew, at("/other"));
  assert.equal(await toggle().getAttribute("aria-pressed"), "false");
  await tabNamed(crew, "Pressed at 1280").click();
  await isHeld("390x844");
  await tabNamed(crew, "Pressed at 1280").click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: "Move to the middle" }).click();
  await preset("Laptop", "middle").click();
  await isHeld("1280x800");

  await crew.window.keyboard.press(`${MOD}+f`);
  const find = over(crew, "middle").getByRole("textbox", { name: "Find in page" });
  void inPage(crew, at("/page"), "void setTimeout(() => confirm('Sure?')); 1");
  const card = over(crew, "middle").getByRole("dialog");
  await card.waitFor();
  const room = (await over(crew, "middle").boundingBox())!;
  for (const part of [find, card]) {
    const box = (await part.boundingBox())!;
    assert.ok(box.x >= room.x && box.y >= room.y && box.x + box.width <= room.x + room.width && box.width > 100, JSON.stringify(box));
  }
  await card.getByRole("button", { name: "Cancel" }).click();
  await find.press("Escape");
  assert.equal(await inPage(crew, at("/page"), "window.mark"), "here");
  await panel(crew, "middle").getByRole("button", { name: "Close responsive view" }).press("Enter");
  assert.equal(await toggle("middle").evaluate((button) => button === document.activeElement), true, "the keys go back to where it is turned on");
});

test("while an agent has the page its size is as it was, and it presses where it means to", async () => {
  await allowAll(crew);
  const agent = await agentAtWork(crew, { name: "Personal", shown: false });
  const tab = await agent.open(at("/page?agent"));
  await loaded(crew, at("/page?agent"));
  await tabNamed(crew, "Page").click();
  assert.equal(await toggle().isDisabled(), true);
  await holdBar(crew).getByRole("button", { name: "Take control" }).click();
  await toggle().click();
  await preset("Tablet").click();
  await isHeld("820x1180", "/page?agent");
  await holdBar(crew).getByRole("button", { name: "Hand back" }).click();
  const pressed = await agent.tool("browser_act", { tab, action: "click", uid: await uidOf(agent, tab, "button") });
  assert.ok(pressed.ok, pressed.text);
  await stripIs(crew, "Other [Pressed at 820]");
  await holdBar(crew).getByText("Personal").waitFor();
  assert.equal(await toggle().isDisabled(), true);
  assert.equal(await preset("Phone").getAttribute("aria-disabled"), "true");
  assert.equal(await field("Width").isDisabled(), true);
  assert.equal(await panel(crew).getByRole("button", { name: "Close responsive view" }).isDisabled(), true);
  assert.equal(await over(crew).locator("[data-edge]").count(), 0);
  await holdBar(crew).getByRole("button", { name: "Take control" }).click();
  await waitFor(async () => !(await toggle().isDisabled()), { message: "it is theirs again" });
  await toggle().click();
  await agent.end();
});
