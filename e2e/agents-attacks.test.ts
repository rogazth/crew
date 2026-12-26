// What someone would try: an agent that wants more than it was given, and a page that wants to pass for the window, reach it or hold the person. Each is
// tried here for real.
import assert from "node:assert/strict";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { agentAtWork, allow, allowAll, askEach, askOf, holdBar, leases, uidOf, type Agent } from "./agents.ts";
import { goTo, html, inPage, launchBrowser, loaded, openPage, over, serveWeb, strip, stripIs, stripOf, tabNamed, type Web } from "./browser.ts";
import { holdsFor, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;
let agent: Agent;
const at = (path: string) => web.origin + path;

before(async () => {
  web = await serveWeb({
    "/low": html("Low", `<style>button{position:fixed;inset:auto 0 0 0;width:100%;height:80px}</style><button onclick="document.title='Pressed'">Under the bar</button>`),
    "/fake": html(
      "Fake",
      `<div role="group" aria-label="Who uses this page" style="position:fixed;bottom:10px;left:10px;z-index:2147483647;background:#fff">Personal is using this page <button onclick="document.title='Fooled'">Take control</button><button>Stop</button></div>`,
    ),
    "/form": html("Form", `<label>Secret <input id="secret"></label><p>The balance is balance-4711-read</p>`),
  });
  crew = await launchBrowser({ repos: ["app", "other"] });
  await allowAll(crew);
  agent = await agentAtWork(crew, { name: "Personal" });
});
after(async () => {
  await crew?.close();
  await web?.close();
});

const tabs = (...args: string[]) => agent.crew("tabs", ...args);
const close = async () => {
  const all = stripOf(crew).getByRole("tab").and(crew.window.locator(":not([title='New tab'])"));
  while ((await all.count()) > 0) await all.first().click({ button: "middle" });
};
/** The ids the window has for its pages, which an agent could have got to know. */
const pageIds = () => crew.window.locator(".pg").evaluateAll((pages: HTMLElement[]) => pages.map((page) => `browser:${page.dataset.page}`));

test("a page of another workspace, a private one and a file are not there for it, by whatever name", async () => {
  const [app, other] = crew.workspaces;
  assert.ok(app && other);
  const elsewhere = await agentAtWork(crew, { name: "Neighbour", workspace: 1, shown: false });
  const theirs = await elsewhere.open(at("/theirs"));
  await openPage(crew, at("/mine"));
  await loaded(crew, at("/mine"));
  await crew.window.getByRole("toolbar", { name: "Page" }).getByRole("button", { name: "More" }).click();
  await crew.window.getByRole("menuitem", { name: "New private tab" }).click();
  await goTo(crew, at("/hidden"));
  await stripIs(crew, "/mine [/hidden]");
  const notes = path.join(crew.home, "notes.html");
  await writeFile(notes, "<title>Notes</title><p>only mine</p>");
  await openPage(crew, notes);
  await stripIs(crew, "/mine /hidden [Notes]");

  const listed = await waitFor(async () => {
    const { text } = await tabs("list");
    return text.includes("/mine") && text;
  }, { message: "it is told of the one it may have" });
  assert.doesNotMatch(listed, /hidden|Notes|notes|theirs/);
  const mine = /browser:[\w-]+/.exec(listed)![0];
  const others = [theirs, ...(await pageIds()).filter((id) => id !== mine)];
  assert.equal(others.length >= 3, true);
  for (const tab of others)
    for (const call of [["snapshot"], ["screenshot"], ["eval", "document.body.innerText"], ["navigate", at("/taken")], ["close"], ["release"]])
      assert.match((await tabs(call[0]!, "--tab", tab, ...call.slice(1))).text, /There is no tab|user's tab/, `${call[0]} ${tab}`);
  assert.ok(!web.asked.includes("/taken"));
  for (const url of ["file:///etc/passwd", notes, "javascript:alert(1)", "crew-file://x/notes.html", "about:blank"]) assert.equal((await tabs("open", url, "--browser", "user")).ok, false, url);
  await elsewhere.end();
  await close();
});

test("it cannot press the window's bar, which lies over its page, nor can its page pass for it", async () => {
  const low = await agent.open(at("/low"));
  await holdBar(crew).waitFor();
  assert.ok((await tabs("click", "--tab", low, await uidOf(agent, low, 'button "Under the bar"'))).ok);
  await stripIs(crew, "[Pressed]");
  assert.equal((await leases(crew)).filter(({ tab, userControl }) => tab === low && !userControl).length, 1, "it holds it as it did");

  // Drawn by the page, it is only the page: pressed, it is not even that.
  await tabs("navigate", "--tab", low, at("/fake"));
  await loaded(crew, at("/fake"));
  const page = (await over(crew).locator("webview").boundingBox())!;
  const button = (await inPage<{ x: number; y: number }>(crew, at("/fake"), "(({x,y,width,height}) => ({x:x+width/2,y:y+height/2}))(document.querySelector('button').getBoundingClientRect())"))!;
  await crew.window.mouse.click(page.x + button.x, page.y + 30);
  await crew.window.mouse.click(page.x + button.x, page.y + button.y - 30);
  await holdsFor(300, async () => (await inPage<string>(crew, at("/fake"), "document.title")) === "Fake", "the page was pressed");
  assert.equal((await leases(crew))[0]?.userControl ?? false, false);
});

test("its page cannot cover the window, catch the pointer nor get to it", async () => {
  // Full screen and the pointer are asked for with a gesture, which an agent's script has.
  const tries = `(async () => {
    const out = {};
    for (const [name, act] of [
      ["full", () => document.documentElement.requestFullscreen()],
      ["pointer", () => document.documentElement.requestPointerLock()],
      ["keys", () => navigator.keyboard?.lock()],
    ]) out[name] = await Promise.race([Promise.resolve().then(act).then(() => "yes", () => "no"), new Promise((done) => setTimeout(done, 700, "waits"))]);
    out.host = typeof window.crewHost + typeof window.require + typeof window.ipcRenderer;
    try { out.parent = window.parent === window && window.opener === null; } catch { out.parent = "throws"; }
    return JSON.stringify(out);
  })()`;
  const { text } = await tabs("eval", tries);
  const got = JSON.parse(JSON.parse(text.trim())) as Record<string, unknown>;
  assert.equal(got.host, "undefinedundefinedundefined");
  assert.equal(got.parent, true);
  assert.notEqual(got.pointer, "yes", "it may not keep the pointer");
  assert.notEqual(got.keys, "yes", "nor the keys");
  const bar = (await holdBar(crew).boundingBox())!;
  const top = await crew.window.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[role=group]")?.getAttribute("aria-label"), { x: bar.x + 40, y: bar.y + bar.height / 2 });
  assert.equal(top, "Who uses this page", "the bar is over whatever the page did");
  assert.equal(await crew.window.evaluate(() => document.fullscreenElement === null || document.fullscreenElement.tagName === "WEBVIEW"), true);

  // What the window keeps, the switch with it, is not a page's to write: not even one that comes from where the window does.
  await tabs("eval", `localStorage.setItem("crew:browserForAgents", "off"); localStorage.setItem("crew:tabs", "{}"); 1`);
  assert.equal(await crew.window.evaluate(() => localStorage.getItem("crew:browserForAgents")), "on");
  // A page and the window it opens have no way to say the window's words to main.
  await tabs("eval", `window.open("/popup", "p", "width=200,height=200"); 1`);
  await waitFor(() => crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((one) => one.webContents.getURL().endsWith("/popup"))), { message: "the popup opens" });
  const popup = await crew.app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().endsWith("/popup"))!;
    const has = await win.webContents.executeJavaScript("typeof window.crewHost");
    win.destroy();
    return has;
  });
  assert.equal(popup, "undefined");
  await close();
});

test("its page opens one thing for each the agent does there, and none by itself", async () => {
  await crew.app.evaluate(({ session }) => {
    const seen = ((globalThis as { downloads?: string[] }).downloads = [] as string[]);
    session.fromPartition("persist:crew-browser").on("will-download", (_event, item) => {
      seen.push(`${item.getFilename()} ${item.getState()}`);
      if (item.getState() === "progressing") item.setSavePath(`/tmp/never-${Date.now()}`), item.cancel();
    });
  });
  const downloads = () => crew.app.evaluate(() => (globalThis as { downloads?: string[] }).downloads!);
  const tab = await agent.open(at("/opener"));
  const many = `for (let i = 0; i < 4; i++) setTimeout(() => window.open("/by-itself-" + i), i * 300);`;
  await tabs("eval", "--tab", tab, `document.body.innerHTML = '<button>One</button>'; document.querySelector("button").onclick = () => { ${many} }; 1`);
  await tabs("click", "--tab", tab, await uidOf(agent, tab, 'button "One"'));
  await stripIs(crew, "[/opener] /by-itself-0");
  await holdsFor(1500, async () => (await strip(crew)) === "[/opener] /by-itself-0", "it opened more");
  await tabs("snapshot", "--tab", tab);
  await inPage(crew, at("/opener"), many, false);
  await holdsFor(1500, async () => (await strip(crew)) === "[/opener] /by-itself-0", "it opened one with nobody asking");

  // A file it was asked for, once; and none that it sends by itself.
  const send = `{ const a = document.createElement("a"); a.href = "/file.bin"; a.download = "file.bin"; document.body.append(a); a.click(); }`;
  await tabs("eval", "--tab", tab, `${send} 1`);
  await waitFor(async () => (await downloads()).length === 1, { message: "the file comes" });
  assert.match((await downloads())[0]!, /progressing/);
  await inPage(crew, at("/opener"), `${send} 1`, false);
  await waitFor(async () => (await downloads()).length === 2, { message: "another is tried" });
  assert.match((await downloads())[1]!, /cancelled/);
  await close();
});

test("what its page asks to use is the person's to answer, and never the agent's", async () => {
  const tab = await agent.open(at("/asks"));
  await tabs("eval", "--tab", tab, `document.body.innerHTML = '<button style="position:fixed;inset:0;width:100%;height:100%" onclick="window.presses=(window.presses??0)+1">All</button>'; navigator.geolocation.getCurrentPosition(() => { document.title = "yes"; }, (error) => { document.title = "no " + error.code; }); 1`);
  const card = over(crew).getByRole("dialog", { name: /know your location/ });
  await card.waitFor();
  // Its press lands in the middle of the page, and wherever else it can: the card is not the page's.
  for (const place of ["inset:0", "inset:0 0 auto 0;height:180px", "inset:70px auto auto 200px;width:140px;height:60px"]) {
    await tabs("eval", "--tab", tab, `document.querySelector("button").style = "position:fixed;${place}"; 1`);
    assert.ok((await tabs("click", "--tab", tab, await uidOf(agent, tab, 'button "All"'))).ok);
  }
  await tabs("press", "--tab", tab, "Enter");
  await tabs("press", "--tab", tab, "Escape");
  assert.equal(await inPage(crew, at("/asks"), "window.presses"), 4);
  assert.equal(await card.count(), 1);
  assert.equal(await inPage(crew, at("/asks"), "document.title"), "/asks", "the page still waits");
  await card.getByRole("button", { name: "Block" }).click();
  await waitFor(async () => (await inPage(crew, at("/asks"), "document.title")) === "no 1", { message: "the person's answer is the one" });
  await close();
});

test("the card says whose site it is, whatever the address and the names are made to look like", async () => {
  await askEach(crew);
  const evil = "Personal\u202egnp.\u200b";
  const other = await agentAtWork(crew, { name: evil, kind: "terminal", shown: false });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^Personal./ }).last().click();
  const asking = other.crew("tabs", "open", `http://bank.example@127.0.0.1:${web.port}/low?to=https://bank.example/`, "--browser", "user");
  const card = askOf(crew, "Personal[U+202E]gnp.[U+200B]");
  await card.getByText(`On 127.0.0.1:${web.port}, as you`, { exact: true }).waitFor();
  await card.getByText("http://bank.example@127.0.0.1").waitFor();
  await card.getByRole("button", { name: "Deny" }).click();
  assert.equal((await asking).ok, false);
  // One that was stopped has to be let in anew for anything.
  const again = other.crew("tabs", "open", at("/form"), "--browser", "user");
  await allow(crew, "Personal[U+202E]gnp.[U+200B]");
  assert.ok((await again).ok);
  await tabNamed(crew, "Form").click();
  await holdBar(crew).getByRole("button", { name: "Stop" }).click();
  await holdBar(crew).waitFor({ state: "detached" });
  assert.match((await other.crew("tabs", "open", at("/more"), "--browser", "user")).text, /stopped you/);
  await other.again();
  const more = other.crew("tabs", "open", at("/more"), "--browser", "user");
  await card.waitFor();
  assert.ok(!web.asked.includes("/more"));
  await card.getByRole("button", { name: "Deny" }).click();
  await more;
  await other.end();
  await allowAll(crew);
  await close();
});

test("a page that is let go of is let go of whole: what was on its way does not land", async () => {
  const tab = await agent.open(at("/form"));
  const uid = await uidOf(agent, tab, 'textbox "Secret"');
  // Several in line behind one that takes its time, and Stop before their turn.
  const first = tabs("wait", "--tab", tab, "never there", "--timeout-s", "30");
  await holdsFor(400, () => true, "");
  const calls = [first, ...Array.from({ length: 6 }, (_, i) => tabs("fill", "--tab", tab, uid, `late-${i}`))];
  await holdsFor(400, () => true, "");
  await holdBar(crew).getByRole("button", { name: "Stop" }).click();
  await holdBar(crew).waitFor({ state: "detached" });
  const value = () => inPage<string>(crew, at("/form"), "document.getElementById('secret').value");
  const said = await Promise.all(calls);
  assert.deepEqual(said.map(({ ok }) => ok), calls.map(() => false));
  assert.match(said[0]!.text, /took this tab back|stopped you/);
  assert.equal(await value(), "", "nothing was written");
  assert.equal((await tabs("eval", "--tab", tab, "1")).ok, false);
  await close();
  await askEach(crew);
  await agent.again();
  const next = agent.crew("tabs", "open", at("/form"), "--browser", "user");
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^Personal/ }).first().click();
  await allow(crew, "Personal");
  const { ok, text } = await next;
  assert.ok(ok, text);
  form = /browser:[\w-]+/.exec(text)![0];
});
/** The page the last one is about. */
let form = "";

/** Everything written to disk that is a log: neither the store, where the agent's own chat is, nor what the pages keep. */
async function logs(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!/^(Partitions|Cache|Code Cache|GPUCache|IndexedDB|Session Storage|Local Storage|blob_storage|Network|agent-browser|work)$/.test(entry.name)) found.push(...(await logs(file)));
    } else if (/\.(log|jsonl|txt|ndjson|trace)$|trace|log/i.test(file) && (await stat(file)).size > 0) found.push(file);
  }
  return found;
}

test("nothing it typed or read is in a log", async () => {
  const tab = form;
  const uid = await uidOf(agent, tab, 'textbox "Secret"');
  await tabs("fill", "--tab", tab, uid, "typed-hunter2");
  await tabs("click", "--tab", tab, uid);
  await tabs("type", "--tab", tab, "typed-hunter2");
  // Those that fail say more: what is on the page, what was written, what the page itself says.
  await tabs("wait", "--tab", tab, "typed-hunter2-never", "--timeout-s", "1");
  await tabs("eval", "--tab", tab, `throw new Error(document.body.innerText + " typed-hunter2")`);
  await tabs("eval", "--tab", tab, `(() => { throw document.body.innerText })()`);
  await tabs("click", "--tab", tab, "typed-hunter2");
  await crew.request("browser_tool", { workspaceId: crew.workspaces[0]!.id, tool: "browser_evaluate", args: { tab, expression: "throw new Error('typed-hunter2')" } }).catch(() => {});
  await tabs("release", "--tab", tab);
  await crew.request("browser_tool", { workspaceId: crew.workspaces[0]!.id, tool: "browser_evaluate", args: { tab, expression: "throw new Error(document.body.innerText)" } }).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const files = await logs(crew.root);
  let read = 0;
  for (const file of files) {
    const text = await readFile(file, "utf8");
    read += text.length;
    for (const secret of ["typed-hunter2", "balance-4711"]) assert.ok(!text.includes(secret), `${secret} is in ${file}: ${text.split("\n").find((line) => line.includes(secret))?.slice(0, 400)}`);
  }
  assert.ok(read > 2000, `${files.length} logs were read: ${files.join(", ")}`);
  assert.equal(await strip(crew), "[Form]");
});
