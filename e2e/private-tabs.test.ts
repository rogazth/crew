// A private tab sees nothing of what the other pages keep and leaves nothing: no history, no way back, no place among the tabs that come back. The ones
// open share what they keep, so do those their pages open, and it goes with the last of them.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { partitionFor } from "../src/lib/browser/bridge.ts";
import { address, bar, goTo, html, inPage, launchBrowser, loaded, openPage, prepare, pressInPage, serveWeb, stripIs, stripOf, tabNamed, type Web } from "./browser.ts";
import { MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;

before(async () => {
  const keeps = (value: string) => (_: unknown, response: import("node:http").ServerResponse) => void response.writeHead(200, { "content-type": "text/html", "set-cookie": `sid=${value}; Path=/; Max-Age=3600` }).end(html(value));
  web = await serveWeb({ "/set/usual": keeps("usual"), "/set/secret": keeps("secret"), "/links": html("Links", `<a id="out" href="/popped" target="_blank">out</a>`) });
  crew = await launchBrowser();
});

after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const cookies = (secret: boolean) => crew.app.evaluate(async ({ session }, partition) => (await session.fromPartition(partition).cookies.get({})).map(({ value }) => value).sort(), partitionFor(secret));
const newPrivate = async () => {
  await bar(crew, "More").click();
  await crew.window.getByRole("menuitem", { name: "New private tab" }).click();
  await waitFor(() => address(crew).evaluate((field) => field === document.activeElement), { message: "its address has the keys" });
};
const sees = (path: string) => inPage<string>(crew, at(path), "document.cookie");

test("it sees nothing of the others and they nothing of it, but its own do", async () => {
  await openPage(crew, at("/set/usual"));
  await stripIs(crew, "[usual]");
  await newPrivate();
  await stripIs(crew, "usual [Private page]");
  await goTo(crew, at("/set/secret"));
  await stripIs(crew, "usual [secret]");
  assert.equal(await sees("/set/secret"), "sid=secret");
  assert.deepEqual([await cookies(false), await cookies(true)], [["usual"], ["secret"]]);
  await goTo(crew, at("/links"));
  await loaded(crew, at("/links"));
  await pressInPage(crew, at("/links"), 5, 200);
  await inPage(crew, at("/links"), `document.getElementById("out").click(); 1`);
  await stripIs(crew, "usual Links [/popped]");
  await loaded(crew, at("/popped"));
  assert.equal(await sees("/popped"), "sid=secret");
});

test("it leaves no history and no way back", async () => {
  // Past what a page waits before it saves its way back.
  await waitFor(async () => crew.request("browser_page_get", { pageId: await stripOf(crew).locator("[data-tab^='browser:']").first().getAttribute("data-tab") }), { message: "the usual page's is saved" });
  await crew.window.waitForTimeout(800);
  const visits = await crew.request<{ url: string }[]>("browser_history_suggest", { text: "", limit: 20 });
  assert.deepEqual(visits.map(({ url }) => new URL(url).pathname), ["/set/usual"]);
  const kept = await crew.window.evaluate(() => JSON.stringify(localStorage));
  assert.doesNotMatch(kept, /secret|popped|links/i);
});

test("what they kept goes with the last of them, and none comes back", async () => {
  const close = async (name: string) => tabNamed(crew, name).click({ button: "middle" });
  await close("/popped");
  await crew.window.waitForTimeout(1500);
  assert.deepEqual(await cookies(true), ["secret"], "while one is open it stays");
  await close("Links");
  await waitFor(async () => (await cookies(true)).length === 0, { message: "it is gone" });
  assert.deepEqual(await cookies(false), ["usual"]);
  await crew.window.getByRole("tab", { name: "usual" }).focus();
  await crew.window.keyboard.press(`${MOD}+Shift+t`);
  await stripIs(crew, "[usual]");

  await newPrivate();
  await goTo(crew, at("/again"));
  await loaded(crew, at("/again"));
  assert.equal(await sees("/again"), "");
  crew = await prepare(await crew.restart());
  await stripIs(crew, "[usual]");
});
