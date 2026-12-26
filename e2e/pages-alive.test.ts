// A page loads once. Its tab goes from place to place, to the other side and out of sight, its workspace too, a side is dragged over it, and it is the
// same page all along: its scripts, what was typed in it and how far it was read. Electron ends a page whose element is moved in the document.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { html, inPage, launchBrowser, loaded, openPage, over, panel, pressInPage, serveWeb, strip, stripIs, tabNamed, type Side, type Web } from "./browser.ts";
import { waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;
const LONG = `<input id="t"><a id="o" target="_blank" href="/p4">open</a><div style="height:4000px"></div>`;

before(async () => {
  web = await serveWeb({ "/p1": html("One", LONG), "/p2": html("Two", LONG), "/p3": html("Three", LONG), "/p4": html("Four") });
  crew = await launchBrowser({ repos: ["app", "other"] });
});

after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const mark = (path: string) => inPage(crew, at(path), `window.mark = "${path}"; document.getElementById("t").value = "typed ${path}"; scrollTo(0, 900); true`);
const held = (path: string) => inPage(crew, at(path), `[window.mark, document.getElementById("t").value, scrollY]`);

/** Nothing of these was lost, and nothing was asked for again. */
async function untouched(paths: string[], when: string) {
  for (const path of paths) assert.deepEqual(await held(path), [path, `typed ${path}`, 900], `${path} ${when}`);
  assert.deepEqual(web.asked, asked, `a page loaded again ${when}`);
}
let asked: string[] = [];

/** Where a page lies, and where its tab keeps its place. */
const places = (side: Side) =>
  crew.window.evaluate((side) => {
    const box = (selector: string) => {
      const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect();
      return [x, y, width, height];
    };
    return [box(`.pg[data-side=${side}][data-shown] webview`), box(`${side === "right" ? ".win-panel" : ".win-main"} .pg-area`)];
  }, side);

async function drag(from: { x: number; y: number }, to: { x: number; y: number }, held?: () => Promise<void>) {
  const { mouse } = crew.window;
  await mouse.move(from.x, from.y);
  await mouse.down();
  await mouse.move(to.x, to.y, { steps: 12 });
  await crew.window.waitForTimeout(250);
  await held?.();
  await mouse.up();
}
async function middleOf(name: string, side: Side = "right") {
  const box = (await tabNamed(crew, name, side).boundingBox())!;
  return { x: box.x + Math.min(30, box.width / 2), y: box.y + box.height / 2 };
}

test("three pages keep what they hold as their tabs are gone to, put in another order and moved to the other side", async () => {
  for (const path of ["/p1", "/p2", "/p3"]) {
    await openPage(crew, at(path));
    await loaded(crew, at(path));
    await mark(path);
  }
  asked = [...web.asked];
  await stripIs(crew, "One Two [Three]");
  for (const name of ["One", "Three", "Two"]) await tabNamed(crew, name).click();
  await untouched(["/p1", "/p2", "/p3"], "after going from tab to tab");

  const end = (await tabNamed(crew, "Three").boundingBox())!;
  await drag(await middleOf("One"), { x: end.x + end.width - 4, y: end.y + end.height / 2 });
  await stripIs(crew, "Two Three [One]");
  await untouched(["/p1", "/p2", "/p3"], "after its tab was put last");

  const middle = (await panel(crew, "middle").boundingBox())!;
  await drag(await middleOf("One"), { x: middle.x + middle.width / 2, y: middle.y + middle.height / 2 });
  await stripIs(crew, "[One]", "middle");
  await untouched(["/p1", "/p2", "/p3"], "after its tab went to the other side");
  const [page, place] = await places("middle");
  assert.deepEqual(page, place);
});

test("a side that is dragged over a page takes it along, and the page takes none of the pointer", async () => {
  const grip = (await crew.window.getByRole("separator", { name: "Resize the right side" }).boundingBox())!;
  const from = { x: grip.x + grip.width / 2, y: 400 };
  await drag(from, { x: from.x - 160, y: 400 }, async () => {
    for (const side of ["middle", "right"] as const) {
      const [page, place] = await places(side);
      assert.deepEqual(page, place, `the ${side} page is where its tab keeps its place, while the side is held`);
    }
  });
  const width = async () => (await panel(crew).boundingBox())!.width;
  const wide = await width();
  // Back over the page that just grew: it would keep the moves to itself.
  await drag({ x: from.x - 160, y: 400 }, from);
  assert.ok((await width()) < wide - 100, "the side followed the pointer over the page");
  await untouched(["/p1", "/p2", "/p3"], "after a side was dragged");
});

test("the right side closed and opened, and the window over another workspace and back", async () => {
  await crew.window.getByRole("button", { name: "Hide the right side" }).click();
  await over(crew).waitFor({ state: "hidden" });
  await crew.window.getByRole("button", { name: "Show the right side" }).click();
  await over(crew).waitFor();
  await untouched(["/p1", "/p2", "/p3"], "after its side closed and opened");

  const go = async (from: string, to: string) => {
    await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: from, exact: true }).click();
    await crew.window.getByRole("menuitemradio", { name: to }).or(crew.window.getByRole("menuitem", { name: to })).first().click();
  };
  await go("app", "other");
  await over(crew).waitFor({ state: "hidden" });
  assert.equal(await crew.window.locator(".pg[data-shown]").count(), 0);
  await go("other", "app");
  await stripIs(crew, "[One]", "middle");
  await over(crew, "middle").waitFor();
  await untouched(["/p1", "/p2", "/p3"], "after the window was in another workspace");
});

test("a page another opens comes beside it, and one that closes moves nobody", async () => {
  await tabNamed(crew, "Two").click();
  await pressInPage(crew, at("/p2"), 300, 300);
  void inPage(crew, at("/p2"), `document.getElementById("o").click()`);
  await stripIs(crew, "Two [Four] Three");
  await loaded(crew, at("/p4"));
  asked = [...web.asked];
  await tabNamed(crew, "Four").click({ button: "middle" });
  // Back to the one it came from.
  await stripIs(crew, "[Two] Three");
  await untouched(["/p1", "/p2", "/p3"], "after a page beside them opened and closed");
  await waitFor(async () => (await inPage(crew, at("/p4"), "1")) === null, { message: "the closed page is gone" });
  assert.equal(await strip(crew, "middle"), "[One]");
});
