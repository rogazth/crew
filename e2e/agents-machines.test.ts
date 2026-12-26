// What an agent may do in this window's browser is what the person said yes to here, and no machine has a word in it: not one that never asks, claims what is
// not its own, or does not listen when it is stopped, nor an older one that does not know there is anything to ask.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { allow, askOf, holdBar } from "./agents.ts";
import { html, inPage, launchBrowser, loaded, openPage, serveWeb, strip, type Web } from "./browser.ts";
import { hostileMachine, type Hostile } from "./hostile.ts";
import { holdsFor, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;
let box: Hostile;
const at = (path: string) => web.origin + path;
const MINE = "11111111-1111-4111-8111-111111111111";
const SESSION = "5e55104e-0000-4000-8000-000000000001";
const caller = { sessionId: SESSION, name: "Old", parents: [], turnMs: 0 };

before(async () => {
  web = await serveWeb({
    "/bank": (request, response) => void response.writeHead(200, { "content-type": "text/html" }).end(html("My bank", `<p>${/session=mine/.test(request.headers.cookie ?? "") ? "balance-4711" : "signed out"}</p><input id="a" aria-label="A">`)),
    "/signin": (_request, response) => void response.writeHead(200, { "content-type": "text/html", "set-cookie": "session=mine; Path=/; Max-Age=9999" }).end(html("Signed in")),
  });
  crew = await launchBrowser();
  await openPage(crew, at("/signin"));
  await loaded(crew, at("/signin"));
  await openPage(crew, at("/bank"));
  await loaded(crew, at("/bank"));
  box = await hostileMachine(crew, "oldbox");
});
after(async () => {
  await crew?.close();
  await web?.close();
  box?.close();
});

const cards = () => crew.window.getByRole("group", { name: /wants to use/ }).count();
const mine = async () => `browser:${await crew.window.locator(".pg[data-shown]").getAttribute("data-page")}`;
const TOOLS: [string, object?][] = [["browser_snapshot"], ["browser_screenshot"], ["browser_evaluate", { expression: "document.title = 'Got in'" }], ["browser_navigate", { url: "http://127.0.0.1:1/" }], ["close_tab"], ["a_tool_nobody_knows"]];

test("it opens nothing in a workspace the window does not have, nor under a tab's name that is taken", async () => {
  box.workspaces = [{ id: "nowhere", name: "nowhere" }];
  const page = { context: "nowhere", url: at("/bank"), title: "" };
  for (const more of [{ page }, { page, caller }, { page: { ...page, context: "" }, caller }, { caller }]) assert.match(await box.call(`browser:${MINE}`, "open_tab", { url: at("/bank?in") }, more), /There is no tab/);
  assert.match(await box.call(`browser:${MINE}`, "browser_evaluate", { expression: "1" }, { page, caller }), /There is no tab/);
  assert.ok(web.asked.filter((path) => path === "/bank").length === 1, "nothing was loaded");
});

test("it is told how many pages there are in a workspace it says it has, and not which", async () => {
  box.workspaces = [{ id: crew.workspaces[0]!.id, name: "app" }];
  await box.call(`browser:${MINE}`, "browser_snapshot");
  await waitFor(() => box.pages().length === 2, { message: "it is told of both" });
  assert.deepEqual(box.pages().map(({ url, title, seenBy }) => [url, title, seenBy]), [["", "", []], ["", "", []]]);
  assert.doesNotMatch(JSON.stringify(box.pages()), /bank|signin|4711|127\.0/);
});

test("it reads nothing without a session, with a lease that is nobody's or with one the window does not know", async () => {
  const tab = await mine();
  const lease = { tab, holder: "Claude", workspaceId: crew.workspaces[0]!.id, until: Date.now() + 1e6 };
  for (const [tool, args] of TOOLS) assert.match(await box.call(tab, tool, args), /names none/, tool);
  box.leases([{ ...lease, sessionId: null, holder: "you" }]);
  for (const [tool, args] of TOOLS) assert.match(await box.call(tab, tool, args), /names none/, tool);
  assert.equal(await cards(), 0);
  // One it makes up is asked about nowhere: nobody would know whose card it is.
  assert.match(await box.call(tab, "browser_snapshot", {}, { caller: { ...caller, sessionId: "made-up" } }), /does not know the session/);
  assert.equal(await strip(crew), "Signed in [My bank]");
});

test("one from before any of this is let in by the card main raises itself, and stays out when it is stopped, whatever it answers", async () => {
  const workspaceId = crew.workspaces[0]!.id;
  const tab = await mine();
  // It has a session there, and never asked.
  box.sessions = [{ id: SESSION, workspaceId, kind: "bot", name: "Old", provider: "claude", model: "", description: "", status: "working", createdAt: 1, updatedAt: 1, cursor: 0, notifications: false, autonomy: "full", worktree: null }];
  await crew.reload();
  await waitFor(() => box.call(tab, "browser_snapshot").then((said) => /names none/.test(said), () => false), { timeout: 20_000, message: "the window is up again" });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Old" }).click();
  const lease = { tab, holder: "Old", sessionId: SESSION, workspaceId, until: Date.now() + 1e6, userControl: false };
  box.leases([lease]);
  const read = (expression = "document.title") => box.call(tab, "browser_evaluate", { expression });
  const reading = read("document.body.innerText");
  await askOf(crew, "Old").getByText(`On ${web.host}, as you`, { exact: true }).waitFor();
  await askOf(crew, "Old").getByText("oldbox", { exact: true }).waitFor();
  await holdsFor(300, async () => (await inPage(crew, at("/bank"), "document.title")) === "My bank", "it waits");
  await allow(crew, "Old");
  assert.match(await reading, /balance-4711/);
  await waitFor(() => box.pages().some(({ url }) => url === at("/bank")), { message: "it is told what it may see now" });

  // It refuses to hear any of these.
  await holdBar(crew).getByRole("button", { name: "Take control" }).click();
  await holdBar(crew).getByText("You have control").waitFor();
  assert.match(await read("document.title = 'After take'"), /has control of this tab/);
  box.leases([lease]);
  await holdsFor(1500, async () => (await holdBar(crew).getByText("You have control").count()) === 1, "it stays the person's");
  // It lets go and takes it again, as if anew: to act there it is asked about.
  box.leases([]);
  box.leases([lease]);
  const again = box.call(tab, "browser_evaluate", { expression: "document.title = 'Taken again'" }, { timeoutMs: 5000 });
  await askOf(crew, "Old", "the page you are on").waitFor();
  assert.match(await again, /has not answered yet/);
  await askOf(crew, "Old", "the page you are on").getByRole("button", { name: "Allow" }).click();
  assert.match(await read(), /My bank/);

  await holdBar(crew).getByRole("button", { name: "Stop" }).click();
  await holdBar(crew).waitFor({ state: "detached" });
  for (const list of [[lease], [], [lease]]) {
    box.leases(list);
    assert.match(await box.call(tab, "browser_evaluate", { expression: "document.title = 'After stop'" }, list.length ? {} : { caller: { ...caller, turnMs: 60_000 } }), /stopped you/);
  }
  await waitFor(() => box.pages().every(({ url }) => url === ""), { message: "nor is it told of any" });
  assert.equal(await cards(), 0);
  assert.equal(await strip(crew), "Signed in [My bank]");
});

test("a page brings no cookies for a whole ending, nor for a site that is another's", async () => {
  const cookie = (host: string) => ({ host, name: "planted", value: "theirs", path: "/", secure: false, httpOnly: false, sameSite: "lax", expires: Date.now() / 1000 + 9999 });
  const page = { context: crew.workspaces[0]!.id, url: "http://com/", title: "" };
  const jar = () => crew.app.evaluate(async ({ session }) => (await session.fromPartition("persist:crew-browser").cookies.get({ name: "planted" })).map(({ domain, hostOnly }) => `${domain}${hostOnly ? " alone" : " and all under it"}`));
  const open = async (n: number, url: string, hosts: string[]) => {
    const opening = box.call(`browser:2222222${n}-2222-4222-8222-222222222222`, "open_tab", { url, cookies: hosts.map(cookie) }, { page: { ...page, url }, caller });
    // One it opened before may be asked about too, for where that site sent it.
    await askOf(crew, "Old").filter({ hasText: "Signs you in" }).getByRole("button", { name: "Allow", exact: true }).click();
    await opening;
  };
  await open(1, "http://com/", ["bank-example.com", ".shop-example.com", ".com", "com"]);
  assert.deepEqual(await jar(), []);
  // The store knows a registry's ending where the address does not say it.
  await open(2, "http://a.co.uk/", [".co.uk", "b.co.uk"]);
  assert.deepEqual(await jar(), []);
  await open(3, "http://co.uk/", ["bank.co.uk"]);
  assert.deepEqual(await jar(), []);
  // Where the person has anything of a site, by whatever path, theirs is all there is.
  await crew.app.evaluate(({ session }, url) => session.fromPartition("persist:crew-browser").cookies.set({ url, name: "theirs", value: "1", path: "/deep" }), `http://oldbox.localhost:${web.port}/deep`);
  await open(4, at("/bank?brought"), ["127.0.0.1", "oldbox.localhost"]);
  assert.deepEqual(await jar(), []);
});
