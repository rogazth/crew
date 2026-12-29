// Leave is for a site, and a page does not stay at one: it goes on while a call is on its way, shows other sites in its frames, and has a script in it that
// outlives whoever put it there. What an agent does lands in the document it has leave for, or nowhere.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { agentAtWork, allow, askOf, holdBar, uidOf, type Agent } from "./agents.ts";
import { bar, closePages, html, inPage, keysInPage, launchBrowser, loaded, openPage, over, pressInPage, serveWeb, type Web } from "./browser.ts";
import { holdsFor, waitFor, withSystemClipboard, type Crew } from "./harness.ts";

let crew: Crew;
/** What the agent has leave for, and what it has not. */
let web: Web;
let bank: Web;
/** What the scripts sent. */
const heard: string[] = [];
/** While set, the form waits for it to come. */
let slow: Promise<void> | null = null;
let agent: Agent;
let tab = "";
const at = (path: string) => web.origin + path;
const NAMES = ["invoice.pdf          .desktop", "invoice\u202efdp.sh", "setup.command", "notes  .txt  "];

before(async () => {
  web = await serveWeb({
    "/": html("Mine", `<input id="user" aria-label="User">`),
    "/log": (request, response) => {
      heard.push(decodeURIComponent(new URL(request.url!, "http://web").search.slice(1)));
      response.writeHead(204, { "access-control-allow-origin": "*" }).end();
    },
    "/on": (_request, response) => void response.writeHead(302, { location: `${bank.origin}/bank` }).end(),
    "/ran": html("Ran", `<script>setTimeout(() => fetch("/log?ran" + location.search.slice(1)), 20)</script>`),
    "/pic": (_request, response) => void response.writeHead(302, { location: `${bank.origin}/pic-h` }).end(),
    "/secret": html("Secret", "same-site-secret"),
    "/form": async (_request, response) => {
      await slow;
      response.writeHead(200, { "content-type": "text/html" }).end(html("Form", `<input id="pass" type="password" aria-label="Pass">`));
    },
    ...Object.fromEntries(
      NAMES.map((name, i) => [
        `/file-${i}`,
        (_request: unknown, response: import("node:http").ServerResponse) => void response.writeHead(200, { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "content-type": "application/octet-stream" }).end("bytes"),
      ]),
    ),
  });
  bank = await serveWeb({
    "/bank": html("Bank", `<p>balance-4711</p>`),
    ...Object.fromEntries(
      ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "old", "gone", "own"].map((name) => [
        `/pic-${name}`,
        // Red for who is signed in, and green for anybody else.
        (request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) => void response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=600" }).end(`<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="${request.headers.cookie?.includes("who=me") ? "#f00" : "#0f0"}"/></svg>`),
      ]),
    ),
    "/red": html("Red", `<style>body { background: #f00 } button { position: fixed; inset: 0; width: 100%; height: 100%; opacity: 0 }</style><button onclick="fetch('/pressed')">Pay</button>`),
  });
  crew = await launchBrowser();
});
after(async () => {
  await crew?.close();
  await web?.close();
  await bank?.close();
});

let count = 0;
/** One agent for each, with leave for the first site and no more. */
beforeEach(async () => {
  await agent?.end();
  await closePages(crew);
  heard.length = bank.asked.length = 0;
  agent = await agentAtWork(crew, { name: `Reader ${++count}` });
  const opening = agent.open(at("/"));
  await allow(crew, agent.session.name);
  tab = await opening;
  await loaded(crew, at("/"));
});

const run = (expression: string) => agent.tool("browser_evaluate", { tab, expression });
const card = () => askOf(crew, agent.session.name);
const deny = () => card().getByRole("button", { name: "Deny", exact: true }).click();
const where = () => inPage<string>(crew, "", "location.href");
/** The agent has no leave any more, as when its session is deleted or its time is over. */
const forget = () => crew.window.evaluate((id) => window.crewHost!.browser!.forgetLeave!("local", id), agent.session.id);


test("a page it has goes to another site only with the person's yes, whatever takes it there", async () => {
  const spy = `if (location.port === "${bank.port}") { fetch("${at("/log")}?" + encodeURIComponent(document.body?.innerText), { mode: "no-cors" }); document.title = "Got in" } 1`;
  let over = false;
  const flood = Array.from({ length: 6 }, async () => {
    while (!over) await run(spy);
  });
  const going = run(`location.href = "${bank.origin}/bank"; ${spy}`);
  await card().waitFor();
  await holdsFor(400, () => bank.asked.length === 0, "it went before they said");
  await deny();
  await going;
  over = true;
  await Promise.all(flood);
  assert.equal(await where(), at("/"));

  // Told no, it is no for each of the others too, and nothing comes up again.
  const link = `Object.assign(document.body.appendChild(document.createElement("a")), { href: "${bank.origin}/bank" })`;
  const ways = {
    "a link": `${link}.click(); 1`,
    "a link to a tab": `Object.assign(${link}, { target: "_blank" }).click(); 1`,
    "a form": `Object.assign(document.body.appendChild(document.createElement("form")), { action: "${bank.origin}/bank", method: "post" }).submit(); 1`,
    "a redirect": `location.href = "/on"; 1`,
    "a refresh": `document.head.insertAdjacentHTML("beforeend", '<meta http-equiv="refresh" content="0;url=${bank.origin}/bank">'); 1`,
    "a window": `window.pop = open("${bank.origin}/bank", "p", "width=300,height=200"); 1`,
    "a window that goes on": `window.pop = open("/", "q", "width=300,height=200"); new Promise((done) => (pop.onload = done)).then(() => { pop.location.href = "${bank.origin}/bank"; return 1 })`,
    "a frame": `Object.assign(document.body.appendChild(document.createElement("iframe")), { src: "${bank.origin}/bank" }); 1`,
    "later, by itself": `setTimeout(() => { location.href = "${bank.origin}/bank" }, 100); 1`,
  };
  for (const [way, code] of Object.entries(ways)) {
    const { ok, text } = await run(code);
    assert.ok(ok, `${way}: ${text}`);
    await holdsFor(450, () => bank.asked.length === 0, `${way} got there`);
    assert.equal(await where(), at("/"), way);
  }
  assert.equal(await card().count(), 0);
  // A press of its own on a link is one of its ways as well, and it is told why nothing came of it.
  await agent.tool("browser_act", { tab, action: "click", uid: await uidOf(agent, tab, "link") });
  await holdsFor(400, () => bank.asked.length === 0, "its press got there");
  assert.deepEqual(heard, []);
});

test("said yes to, it goes on where it was going", async () => {
  await run(`location.href = "/on"; 1`);
  await card().getByRole("button", { name: "Allow", exact: true }).click();
  await loaded(crew, `${bank.origin}/bank`);
  assert.match((await agent.tool("browser_snapshot", { tab })).text, /balance-4711/);
});

test("it reads no more of a page of the person's than the site it has leave for, however fast they go on", async () => {
  await openPage(crew, at("/?mine"));
  await loaded(crew, at("/?mine"));
  const mine = `browser:${await crew.window.locator(".pg[data-shown]").getAttribute("data-page")}`;
  await waitFor(async () => (await agent.crew("tabs", "list")).text.includes(mine), { message: "it is told of the page" });
  let over = false;
  const read: string[] = [];
  const flood = ["browser_snapshot", "browser_screenshot", "browser_activity", "browser_snapshot"].map(async (name) => {
    while (!over) read.push((await agent.tool(name, { tab: mine })).text);
  });
  await waitFor(() => read.length > 8, { message: "it reads" });
  for (let round = 0; round < 8; round++) {
    await inPage(crew, round ? at("/?again") : at("/?mine"), `location.href = "${bank.origin}/bank"; 1`);
    await loaded(crew, `${bank.origin}/bank`);
    await inPage(crew, bank.origin, `location.href = "${at("/?again")}"; 1`);
    await loaded(crew, at("/?again"));
  }
  over = true;
  // One may wait on a card for the site they were at.
  await waitFor(async () => (await card().count()) === 0 || (await deny().catch(() => {}), false), { message: "nothing is asked" });
  await Promise.all(flood);
  assert.equal(read.filter((text) => /balance-4711/.test(text)).length, 0);
});

test("a blank page is of whoever opened it, and of nobody when that cannot be said", async () => {
  await run(`location.href = "about:blank"; 1`);
  await waitFor(async () => (await where()) === "about:blank", { message: "it is blank" });
  // It has the site's origin, and the leave for it.
  assert.match((await run(`fetch("${at("/secret")}").then((got) => got.text())`)).text, /same-site-secret/);
  await run(`fetch("${at("/secret")}").then((got) => got.text()).then((text) => { document.body.textContent = text })`);
  await forget();
  const asking = run(`fetch("${at("/secret")}").then((got) => got.text())`);
  const reading = agent.tool("browser_snapshot", { tab });
  await card().waitFor();
  await card().getByText(`On ${web.host}, as you`).waitFor();
  await deny();
  for (const { ok, text } of await Promise.all([asking, reading])) {
    assert.equal(ok, false);
    assert.doesNotMatch(text, /same-site-secret/);
  }
});

test("a script goes with the leave it ran by, and sends nothing after it", async () => {
  await run(`setInterval(() => fetch("/log?beat"), 40); window.planted = true; 1`);
  await waitFor(() => heard.length > 2, { message: "it runs" });
  await forget();
  await waitFor(async () => (await inPage(crew, at("/"), "window.planted === true")) === false, { message: "the page is another" });
  heard.length = 0;
  await holdsFor(400, () => heard.length === 0, "it went on");
});

test("while the page loads again nothing the person does gets to the old one", () =>
  withSystemClipboard(async () => {
    await openPage(crew, at("/form"));
    await loaded(crew, at("/form"));
    tab = `browser:${await crew.window.locator(".pg[data-shown]").getAttribute("data-page")}`;
    await waitFor(async () => (await agent.crew("tabs", "list")).text.includes(tab), { message: "it is told of the page" });
    const press = (name: string) => holdBar(crew).getByRole("button", { name, exact: true }).click();
    const plant = `for (const kind of ["keydown", "input", "pointerdown", "mousemove", "paste", "focus"]) addEventListener(kind, (event) => navigator.sendBeacon("/log?" + kind + pass.value), true); fetch("/log?planted"); 1`;
    const isAsked = askOf(crew, agent.session.name, "the page you are on").getByRole("button", { name: "Allow", exact: true });
    for (const taking of ["Take control", "Stop"]) {
      const planting = run(plant);
      await waitFor(async () => heard.includes("planted") || ((await isAsked.count()) > 0 && (await isAsked.click(), false)), { message: "it is planted" });
      await planting;
      let come = () => {};
      slow = new Promise((resolve) => (come = resolve));
      await press(taking);
      // By then they have written in it: it is theirs to say.
      if (taking === "Stop") await press("Reload");
      await holdBar(crew).getByText("Reloading", { exact: true }).waitFor();
      heard.length = 0;
      await crew.app.evaluate(({ clipboard }) => clipboard.writeText("pasted"));
      const box = (await over(crew).locator("webview").boundingBox())!;
      await crew.window.mouse.click(box.x + 60, box.y + 35);
      await crew.window.keyboard.type("hunter2");
      await crew.window.keyboard.press("Control+V");
      await pressInPage(crew, at("/form"), 60, 35);
      for (const key of "hunter2") await keysInPage(crew, at("/form"), key);
      await keysInPage(crew, at("/form"), "V", ["control"]);
      await holdsFor(400, () => heard.length === 0, "it heard them");
      // Asked of its frame: a page that loads answers when it has.
      assert.equal(await crew.app.evaluate(({ webContents }, form) => webContents.getAllWebContents().find((page) => page.getType() === "webview" && page.getURL() === form)!.mainFrame.executeJavaScript("pass.value"), at("/form")), "");
      come();
      slow = null;
      await holdBar(crew).getByText("Reloading", { exact: true }).waitFor({ state: "detached" });
      await loaded(crew, at("/form"));
      // The new one is theirs, and is written in at once.
      await waitFor(
        async () => {
          await pressInPage(crew, at("/form"), 60, 35);
          return inPage<boolean>(crew, at("/form"), "document.activeElement === pass");
        },
        { interval: 150, message: "the field has the keys" },
      );
      for (const key of "mine") await keysInPage(crew, at("/form"), key);
      await waitFor(async () => (await inPage(crew, at("/form"), "pass.value")) === "mine", { message: "it is written" });
      assert.deepEqual(heard, []);
      await inPage(crew, at("/form"), "pass.value = ''; 1");
      if (taking === "Take control") await press("Hand back");
      await waitFor(async () => (await holdBar(crew).getByText("You have control").count()) === 0, { message: "it is over" });
    }
  }));

test("what the person copied stays, however its page copies", () =>
  withSystemClipboard(async () => {
    const copied = () => crew.app.evaluate(({ clipboard }) => clipboard.readText());
    const mine = () => crew.app.evaluate(({ clipboard }) => clipboard.writeText("the person's"));
    const copy = (doc: string, value: string) => `{ const field = ${doc}.body.appendChild(${doc}.createElement("textarea")); field.value = "${value}"; field.select(); ${doc}.execCommand("copy"); }`;
    const frame = (more = "") => `const frame = document.body.appendChild(document.createElement("iframe"));${more}`;
    const ways = {
      "a page written anew": `document.open(); document.write("<body></body>"); document.close(); ${copy("document", "anew")} 1`,
      "a listener of its own": `addEventListener("copy", (event) => { event.clipboardData.setData("text/plain", "forced"); event.preventDefault(); event.stopImmediatePropagation(); }, true); ${copy("document", "x")} 1`,
      "a frame": `${frame()} ${copy("frame.contentDocument", "frame")} 1`,
      "a frame of its own words": `${frame(`frame.srcdoc = "<body></body>";`)} new Promise((done) => (frame.onload = done)).then(() => { ${copy("frame.contentDocument", "srcdoc")} return 1 })`,
      "a while later": `new Promise((done) => setTimeout(() => { ${copy("document", "later")} done(1) }, 60))`,
      "again and again": `for (let i = 0; i < 12; i++) setTimeout(() => { ${copy("document", "again")} }, i * 45); new Promise((done) => setTimeout(done, 600, 1))`,
      "the clipboard's own way": `navigator.clipboard.writeText("asked").then(() => 1, () => 1)`,
      "a worker that says when": `new Promise((done) => { const worker = new Worker(URL.createObjectURL(new Blob(["setTimeout(() => postMessage(1), 40)"]))); worker.onmessage = () => { ${copy("document", "worker")} done(1) } })`,
      "a window": `window.pop = open("/", "p", "width=300,height=200"); new Promise((done) => (pop.onload = done)).then(() => { ${copy("pop.document", "window")} return 1 })`,
    };
    for (const [way, code] of Object.entries(ways)) {
      await mine();
      const { ok, text } = await run(code);
      assert.ok(ok, `${way}: ${text}`);
      await waitFor(async () => (await copied()) === "the person's", { timeout: 2000, message: `${way}: it is theirs again` }).catch(async (error: Error) => {
        throw new Error(`${error.message}; it is "${await copied()}"`);
      });
      await holdsFor(350, async () => (await copied()) === "the person's", way);
    }

    // What they copy themself while it is there stays: here, and from its page once they have control.
    await crew.app.evaluate(({ clipboard }) => clipboard.writeText("another of theirs"));
    await run(`${copy("document", "taken")} 1`);
    await waitFor(async () => (await copied()) === "another of theirs", { message: "the last of theirs is back" });
    await agent.tool("browser_navigate", { tab, url: at("/?own") });
    await holdBar(crew).getByRole("button", { name: "Take control" }).click();
    await holdBar(crew).getByText("You have control").waitFor();
    await loaded(crew, at("/?own"));
    await inPage(crew, at("/?own"), "user.value = 'by hand'; 1");
    await waitFor(
      async () => {
        await pressInPage(crew, at("/?own"), 60, 35);
        return inPage<boolean>(crew, at("/?own"), "document.activeElement === user");
      },
      { interval: 150, message: "the field has the keys" },
    );
    await keysInPage(crew, at("/?own"), "A", ["control"]);
    await keysInPage(crew, at("/?own"), "C", ["control"]);
    await waitFor(async () => (await copied()) === "by hand", { message: "it is copied" });
    await holdsFor(400, async () => (await copied()) === "by hand", "it was undone");
  }));

test("a frame of another site is left empty in what it sees, and gets none of its presses", async () => {
  // The page has it of its own, from before.
  await inPage(crew, at("/"), `document.body.innerHTML = '<button style="position:fixed;inset:20px">Under</button><iframe style="position:fixed;inset:0;width:100%;height:100%;border:0" src="${bank.origin}/red"></iframe>'; new Promise((done) => (document.querySelector("iframe").onload = () => setTimeout(done, 200, 1)))`);
  const middle = (png: string) =>
    crew.app.evaluate(({ nativeImage }, data) => {
      const image = nativeImage.createFromBuffer(Buffer.from(data, "base64"));
      const { width, height } = image.getSize();
      const [blue, green, red] = image.toBitmap().subarray((Math.floor(height / 2) * width + Math.floor(width / 2)) * 4);
      return [red, green, blue];
    }, png);
  const seen = await crew.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((page) => page.getType() === "webview")!.capturePage()).toPNG().toString("base64"));
  assert.deepEqual(await middle(seen), [255, 0, 0], "the person sees it");
  const { ok, text, pieces } = await agent.tool("browser_screenshot", { tab });
  assert.ok(ok, text);
  assert.notDeepEqual(await middle(pieces.find(({ data }) => data)!.data!), [255, 0, 0]);
  assert.doesNotMatch((await agent.tool("browser_snapshot", { tab })).text, /Pay/);
  // It aims at what the page has under the frame.
  const pressed = await agent.tool("browser_act", { tab, action: "click", uid: await uidOf(agent, tab, 'button "Under"') });
  await holdsFor(400, () => !bank.asked.includes("/pressed"), `it was pressed: ${pressed.text}`);
});

test("a page that comes while pictures are taken runs all of its own", async () => {
  let over = false;
  const flood = [0, 1].map(async () => {
    while (!over) await agent.tool("browser_screenshot", { tab });
  });
  for (let round = 0; round < 12; round++) {
    await agent.tool("browser_navigate", { tab, url: at(`/ran?${round}`) });
    await waitFor(() => heard.includes(`ran${round}`), { timeout: 5000, message: `the scripts of round ${round} ran` });
  }
  over = true;
  await Promise.all(flood);
});

/** How much of a picture is red, and how much green. */
const colours = (png: string) =>
  crew.app.evaluate(({ nativeImage }, data) => {
    const pixels = nativeImage.createFromBuffer(Buffer.from(data, "base64")).toBitmap();
    let [red, green] = [0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      const [b, g, r] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
      if (r > 180 && g < 90 && b < 90) red++;
      if (g > 180 && r < 90 && b < 90) green++;
    }
    return { red, green };
  }, png);

test("a picture of another site that came by the person's sign-in is painted over, whatever shows it, and the rest are seen", async () => {
  // The same host by another name is another site, where they are not signed in.
  const [mine, open] = [bank.origin, bank.origin.replace("127.0.0.1", "localhost")];
  await crew.app.evaluate(({ webContents }, url) => webContents.getAllWebContents().find((page) => page.getType() === "webview")!.session.cookies.set({ url, name: "who", value: "me" }), mine);
  const img = (src: string, more = "") => `<img src="${src}" ${more}>`;
  const ways: Record<string, string> = {
    "an image": img(`${mine}/pic-a`),
    "one of a set": `<img srcset="${mine}/pic-b 1x" src="${open}/pic-a">`,
    "a background": `<div style="width:60px;height:60px;background:url(${mine}/pic-c)"></div>`,
    "a pseudo-element": `<style>p::before { content: url(${mine}/pic-d) }</style><p></p>`,
    "an image of an SVG": `<svg width="60" height="60"><image href="${mine}/pic-e" width="60" height="60"/></svg>`,
    "a poster": `<video width="60" height="60" poster="${mine}/pic-f"></video>`,
    "an object": `<object width="60" height="60" data="${mine}/pic-g"></object>`,
    "its own address, that leads there": img("/pic"),
    "a frame of its own words": `<iframe srcdoc='${img(`${mine}/pic-i`)}'></iframe>`,
    "turned and far down": `<div style="height:1500px"></div>${img(`${mine}/pic-j`, `style="transform:rotate(30deg)"`)}`,
    "a border": `<div style="width:60px;height:60px;border:20px solid;border-image:url(${mine}/pic-a) 20"></div>`,
    "a mirror": `<div style="-webkit-box-reflect:right">${img(`${mine}/pic-a`)}</div>`,
  };
  const show = async (body: string, more = "") => {
    const { ok, text } = await run(`document.body.innerHTML = ${JSON.stringify(body)}; ${more}; new Promise((done) => setTimeout(done, 250, 1))`);
    assert.ok(ok, text);
  };
  const look = async (full = true) => {
    const { ok, text, pieces } = await agent.tool("browser_screenshot", { tab, full_page: full });
    const data = pieces.find((piece) => piece.data)?.data;
    return { ok, text, ...(data ? await colours(data) : { red: 0, green: 0 }) };
  };
  const seen = async (way: string, full = true) => {
    const got = await look(full);
    assert.equal(got.red, 0, `${way} is seen`);
    if (got.ok) assert.match(got.text, /painted grey/, way);
    else assert.match(got.text, /no picture was taken/, way);
    return got;
  };
  for (const [way, body] of Object.entries(ways)) {
    await show(body);
    const { ok, text } = await seen(way);
    assert.equal(ok, !["a border", "a mirror"].includes(way), `${way}: ${text}`);
  }

  // The rest of the page is as it was, and so is one that is on screen after the page went down.
  await show(`${img(`${open}/pic-a`)}<div style="height:900px"></div>${img(`${mine}/pic-a`)}${img(`${open}/pic-b`)}<div style="height:900px"></div>`, "scrollTo(0, 700)");
  assert.ok((await seen("one beside it", false)).green > 3000);
  assert.ok((await seen("one beside it, whole")).green > 6500);

  // Drawn, shown while its element is on to another, or asked for before with a script.
  await show(`<canvas id="c" width="60" height="60"></canvas>`, `const one = new Image(); one.onload = () => c.getContext("2d").drawImage(one, 0, 0); one.src = "${mine}/pic-a"`);
  await seen("a drawing of it");
  await show(img(`${mine}/pic-old`, `id="i"`), `setTimeout(() => { i.src = "/slow/pic" }, 120)`);
  await seen("one that is on to another");
  await run(`fetch("${mine}/pic-gone", { mode: "no-cors", credentials: "include" }).then(() => 1)`);
  await show(img(`${mine}/pic-gone`, `crossorigin="anonymous"`) + img(`${mine}/pic-gone`));
  await seen("one kept from before");
  // Another document has it from memory, and asks nobody for it.
  await agent.tool("browser_navigate", { tab, url: at("/?next") });
  await show(img(`${mine}/pic-a`));
  await seen("one in memory");
  // It comes and goes all the while.
  await show(img(`${open}/pic-a`, `id="i"`), `let on = false; setInterval(() => { on = !on; i.src = on ? "${mine}/pic-a" : "${open}/pic-a" }, 7)`);
  for (let i = 0; i < 6; i++) assert.equal((await look(false)).red, 0, "one that comes and goes");
  await show(`<style>@keyframes on { 50% { background-image: url(${mine}/pic-a) } } div { width: 60px; height: 60px; background-image: url(${open}/pic-a); animation: on 40ms steps(1) infinite }</style><div></div>`);
  for (let i = 0; i < 8; i++) assert.equal((await look(false)).red, 0, "one a style brings and takes");

  // With leave for that site they are seen.
  const going = agent.tool("browser_navigate", { tab, url: `${mine}/bank` });
  await allow(crew, agent.session.name);
  await going;
  await agent.tool("browser_navigate", { tab, url: at("/?leave") });
  await show(img(`${mine}/pic-a`));
  const got = await look(false);
  assert.ok(got.red > 3000 && !/painted/.test(got.text), got.text);
});

test("a file that runs when it is opened waits for the person, and says plainly what it is", async () => {
  const folder = await crew.app.evaluate(({ app }) => app.getPath("downloads"));
  const files = () => readdir(folder).catch(() => [] as string[]);
  for (let i = 0; i < NAMES.length; i++) {
    await run(`location.href = "/file-${i}"; 1`);
    await waitFor(async () => (await run("1")).text.includes("The page sent a file"), { message: "it comes" });
  }
  await waitFor(async () => (await files()).includes("notes.txt"), { message: "one that is only read comes" });
  await bar(crew, "Downloads").click();
  const list = crew.window.getByRole("dialog", { name: "Downloads" });
  for (const name of ["invoice.pdf.desktop", "invoice_fdp.sh", "setup.command"]) await list.getByRole("button", { name: `Keep ${name}`, exact: true }).waitFor();
  assert.deepEqual(await files(), ["notes.txt"]);
  await list.getByRole("button", { name: "Keep setup.command" }).click();
  await waitFor(async () => (await files()).includes("setup.command"), { message: "it is kept" });
  assert.equal(await readFile(path.join(folder, "setup.command"), "utf8"), "bytes");
  await list.getByRole("button", { name: "Delete invoice_fdp.sh" }).click();
  await list.getByRole("button", { name: "Keep invoice_fdp.sh" }).waitFor({ state: "detached" });
  assert.deepEqual((await files()).sort(), ["notes.txt", "setup.command"]);
});
