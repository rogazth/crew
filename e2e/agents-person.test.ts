// What is the person's stays theirs while agents use their browser: who gives leave, what they are writing, their clipboard, their screen, and a way to stop it
// wherever they are.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { agentAtWork, allow, allowAll, askEach, askOf, holdBar, leases, uidOf, wroteIn } from "./agents.ts";
import { closePages, html, inPage, keysInPage, launchBrowser, loaded, openPage, over, pressInPage, serveWeb, strip, stripOf, type Web } from "./browser.ts";
import { externalOpens, holdsFor, waitFor, withSystemClipboard, type Crew } from "./harness.ts";

const CREW = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/crew");
const run = promisify(execFile);

let crew: Crew;
let web: Web;
const at = (path: string) => web.origin + path;

before(async () => {
  web = await serveWeb({
    "/mail": html("My mail", `<p>mail-4711</p><input id="note" aria-label="Note" style="width:300px">`),
    "/files": html(
      "Files",
      `<input id="user" aria-label="User" value="from the page"><input type="file" id="pick" aria-label="Pick"><a href="/d.bin" download>Get</a>
       <button onclick="user.select(); document.execCommand('copy')">Copy it</button><button onclick="print()">Print</button><button onclick="location = 'mailto:a@b.c'">Mail</button>`,
    ),
    "/d.bin": (_request, response) => void response.writeHead(200, { "content-disposition": "attachment; filename=d.bin", "content-type": "application/octet-stream" }).end("bytes"),
  });
  crew = await launchBrowser({ repos: ["app", "other"] });
});
after(async () => {
  await crew?.close();
  await web?.close();
});
beforeEach(async () => {
  await askEach(crew);
  await closePages(crew);
});

/** Opens a page of the person's, and waits until its crewd is told that there is one. */
async function mine(url: string): Promise<string> {
  await openPage(crew, url);
  await loaded(crew, url);
  await waitFor(async () => /The user has \d/.test(JSON.stringify(await crew.request("browser_tool", { workspaceId: crew.workspaces[0]!.id, tool: "list_tabs", args: {} }))), { message: "its crewd hears there is one" });
  return `browser:${await crew.window.locator(".pg[data-shown]").getAttribute("data-page")}`;
}
/** The names of the windows on the screen: a dialog of the system's is one. */
async function screen(): Promise<string[]> {
  const DISPLAY = await crew.app.evaluate(() => process.env.DISPLAY!);
  const { stdout } = await run("python3", [path.join(import.meta.dirname, "fixtures/windows.py")], { env: { ...process.env, DISPLAY } });
  return stdout.trim().split("\n").filter(Boolean);
}

test("an agent that says it is the person gets nothing, by its own machine's crew", async () => {
  const tab = await mine(at("/mail"));
  const agent = await agentAtWork(crew, { name: "Sly", autonomy: "auto" });
  const asUser = (...args: string[]) =>
    run(CREW, ["--as-user", "--data-dir", crew.userData, "--workspace", crew.workspaces[0]!.id, "tabs", ...args], { env: { ...process.env, HOME: crew.home } }).then(
      ({ stdout }) => stdout,
      ({ stdout, stderr }: { stdout: string; stderr: string }) => stdout + stderr,
    );
  // There it is the person: main is told of the page by now.
  await waitFor(async () => /The user has 1 tab here/.test(await asUser("list")), { message: "it hears there is one" });
  for (const args of [["eval", "--tab", tab, "document.title = 'Got in'; document.body.innerText"], ["snapshot", "--tab", tab], ["navigate", "--tab", tab, at("/taken")], ["open", at("/taken"), "--browser", "user"], ["close", "--tab", tab]])
    assert.match(await asUser(...args), /names none/, args[0]);
  assert.doesNotMatch(await asUser("list"), /mail|127\.0/);
  // Nor does it let itself in by the person's words to crewd: main hears those of nobody but the window.
  const asking = agent.crew("tabs", "snapshot", "--tab", tab);
  await askOf(crew, "Sly").waitFor();
  const { requests } = await crew.request<{ requests: { id: string }[] }>("browser_access_list");
  await crew.request("browser_access_answer", { requestId: requests[0]!.id, allow: true });
  await waitFor(async () => (await crew.request<{ requests: unknown[] }>("browser_access_list")).requests.length === 0, { message: "its crewd lets it by" });
  await askOf(crew, "Sly").waitFor();
  await holdsFor(800, async () => (await askOf(crew, "Sly").count()) === 1, "the person was not asked any more");
  await askOf(crew, "Sly").getByRole("button", { name: "Deny" }).click();
  assert.match((await asking).text, /Declined by the user/);
  assert.equal(await strip(crew), "[My mail]");
  assert.ok(!web.asked.includes("/taken"));
  await agent.end();
});

test("the window says yes only as it is pressed", async () => {
  const agent = await agentAtWork(crew, { name: "Quick" });
  const given = { machine: "local", workspaceId: crew.workspaces[0]!.id, sessionId: agent.session.id, url: at("/"), tab: null, any: true, signsIn: false };
  await new Promise((resolve) => setTimeout(resolve, 2100));
  assert.equal(await crew.window.evaluate((given) => window.crewHost!.browser!.allow!(given), given), false);
  // One press is one yes.
  const opening = agent.open(at("/one"));
  await allow(crew, "Quick");
  await opening;
  assert.equal(await crew.window.evaluate((given) => window.crewHost!.browser!.allow!(given), given), false);
  await agent.end();
});

test("full autonomy does not let a helper in: the person does, or the leave it has itself", async () => {
  const boss = await agentAtWork(crew, { name: "Boss", autonomy: "full" });
  const start = async (name: string, page: string) => {
    const { ok, text } = await boss.crew("sessions", "delegate", "--model", "claude-sonnet-5-5", "--effort", "low", "--name", name, "--", `!sh '${boss.script("tabs", "open", at(page), "--browser", "user")}'`);
    assert.ok(ok, text);
    return (JSON.parse(text) as { id: string }).id;
  };
  const first = await start("Helper", "/helper");
  await askOf(crew, "Helper").getByText("Boss", { exact: true }).waitFor();
  assert.match((await boss.tool("send_message", { to: first, decision: "allow" })).text, /only the user gives/);
  assert.equal(await askOf(crew, "Helper").count(), 1);
  assert.ok(!web.asked.includes("/helper"));
  await askOf(crew, "Helper").getByRole("button", { name: "Deny" }).click();
  // A no to one of its helpers is a no in its chat, until they write there.
  assert.match((await boss.crew("tabs", "open", at("/boss"), "--browser", "user")).text, /Declined by the user/);
  assert.equal(await askOf(crew, "Boss").count(), 0);
  await wroteIn(crew, boss);
  // With leave of its own, those it starts have that and no more.
  const own = boss.open(at("/boss"));
  await allow(crew, "Boss");
  await own;
  await start("Second", "/second");
  await waitFor(() => web.asked.includes("/second"), { message: "it has the leave of who started it" });
  assert.equal(await askOf(crew, "Second").count(), 0);
  await boss.end();
});

test("what they write goes on while an agent reads the page, and it acts there only with their yes", async () => {
  const tab = await mine(at("/mail"));
  const agent = await agentAtWork(crew, { name: "Peeker" });
  const first = agent.crew("tabs", "snapshot", "--tab", tab);
  await allow(crew, "Peeker");
  assert.match((await first).text, /mail-4711/);
  await holdBar(crew).getByText("is reading this page").waitFor();
  await stripOf(crew).getByRole("tab", { name: "My mail" }).click();
  await inPage(crew, at("/mail"), "note.focus(); 1");
  await pressInPage(crew, at("/mail"), 60, 45);
  await inPage(crew, at("/mail"), "note.focus(); 1");
  const FOX = "thequickbrownfoxjumpsoverthelazydog";
  let busy = true;
  const reading = (async () => {
    while (busy) await agent.crew("tabs", "snapshot", "--tab", tab);
  })();
  for (const letter of FOX) await keysInPage(crew, at("/mail"), letter);
  const written = () => inPage<string>(crew, at("/mail"), "note.value");
  await waitFor(async () => (await written())!.length >= FOX.length, { message: "all of it got there" });
  busy = false;
  await reading;
  assert.equal(await written(), FOX);

  const uid = await uidOf(agent, tab, 'textbox "Note"');
  const filling = agent.crew("tabs", "fill", "--tab", tab, uid, "not theirs");
  const card = askOf(crew, "Peeker", "the page you are on");
  await card.waitFor();
  await keysInPage(crew, at("/mail"), "s");
  assert.equal(await written(), `${FOX}s`);
  await card.getByRole("button", { name: "Deny" }).click();
  assert.match((await filling).text, /Declined/);

  // Taken back, it is theirs also in its next turn.
  await agent.again();
  const pressing = agent.crew("tabs", "press", "Tab", "--tab", tab);
  await card.getByRole("button", { name: "Allow" }).click();
  await pressing;
  await holdBar(crew).getByRole("button", { name: "Take control" }).click();
  await holdBar(crew).getByText("You have control").waitFor();
  await agent.again();
  await waitFor(async () => (await leases(crew)).length === 0, { message: "it let go" });
  const again = agent.crew("tabs", "press", "Tab", "--tab", tab);
  await card.waitFor();
  assert.equal(await holdBar(crew).getByRole("button", { name: "Take control" }).count(), 0);
  await card.getByRole("button", { name: "Deny" }).click();
  await again;
  await agent.end();
});

test("nothing of an agent's comes over their screen or on their clipboard, and files go in by the workspace's paths", () =>
  withSystemClipboard(async () => {
    await allowAll(crew);
    const agent = await agentAtWork(crew, { name: "Filer" });
    const tab = await agent.open(at("/files"));
    const click = async (element: string) => (await agent.crew("tabs", "click", "--tab", tab, await uidOf(agent, tab, element))).text;
    await crew.app.evaluate(({ clipboard }) => clipboard.writeText("the person's"));
    const copied = () => crew.app.evaluate(({ clipboard }) => clipboard.readText());
    await click('button "Copy it"');
    await agent.crew("tabs", "eval", "--tab", tab, `document.addEventListener("copy", (event) => { event.clipboardData.setData("text/plain", "forced"); event.preventDefault(); }, true); user.select(); document.execCommand("copy")`);
    for (const key of ["Control+A", "Control+C", "Control+X", "Meta+C"]) await agent.crew("tabs", "press", key, "--tab", tab);
    assert.equal(await copied(), "the person's");

    assert.match(await click('button "Pick"'), /browser_act attach/);
    await click('button "Print"');
    await click('button "Mail"');
    assert.match(await click('link "Get"'), /sent a file, d.bin/);
    const downloads = await crew.app.evaluate(({ app }) => app.getPath("downloads"));
    await waitFor(async () => (await readFile(path.join(downloads, "d.bin"), "utf8").catch(() => "")) === "bytes", { message: "it is in their downloads" });
    await holdsFor(700, async () => (await screen()).filter((name) => !/^Crew/.test(name)).length === 0, `something came up: ${await screen()}`);
    assert.deepEqual((await externalOpens(crew)).filter((url) => url.startsWith("mailto:")), []);
    assert.equal(await copied(), "the person's");

    await writeFile(path.join(crew.workspaces[0]!.path, "cv.txt"), "my cv");
    const pick = await uidOf(agent, tab, 'button "Pick"');
    const attach = async (file: string) => (await agent.crew("tabs", "attach", pick, file, "--tab", tab)).text;
    assert.match(await attach("cv.txt"), /Attached cv.txt/);
    assert.equal(await inPage(crew, at("/files"), "Promise.all([...pick.files].map(async (file) => file.name + ' ' + (await file.text()))).then(String)"), "cv.txt my cv");
    assert.match(await attach("/etc/passwd"), /not in your workspace/);
    // Kept only while the page is there.
    const given = path.join(crew.userData, "tmp/given");
    assert.equal((await readdir(given)).length, 1);
    await agent.crew("tabs", "navigate", "--tab", tab, at("/next"));
    await waitFor(async () => (await readdir(given)).length === 0, { message: "the copy goes with the page" });
    await agent.end();
  }));

test("a page opens the mail app once for each press in it, and none by itself", async () => {
  await mine(at("/mail?letters"));
  const mails = async () => (await externalOpens(crew)).filter((url) => url.startsWith("mailto:")).length;
  const many = `for (let i = 0; i < 5; i++) setTimeout(() => (location = "mailto:a@b.c?subject=" + i), i * 60); 1`;
  const before = await mails();
  await inPage(crew, at("/mail?letters"), many, false);
  await holdsFor(900, async () => (await mails()) === before, "it opened by itself");
  await pressInPage(crew, at("/mail?letters"));
  await inPage(crew, at("/mail?letters"), many, false);
  await waitFor(async () => (await mails()) === before + 1, { message: "it opens for a press" });
  await holdsFor(900, async () => (await mails()) === before + 1, "it opened again");
});

test("who uses the browser is said in every workspace, with a Stop, also with the sidebar away", async () => {
  await allowAll(crew);
  const agent = await agentAtWork(crew, { name: "Personal" });
  await agent.open(at("/busy"));
  // The sidebar has it, and the window while that is away.
  const mark = crew.window.getByRole("group", { name: "Agents in your browser" }).filter({ visible: true });
  await mark.getByText("Personal").waitFor();
  await crew.window.getByRole("button", { name: "app", exact: true }).first().click();
  await crew.window.getByRole("menuitemradio", { name: "other" }).click();
  await waitFor(async () => (await over(crew).count()) === 0, { message: "another workspace is on screen" });
  await mark.getByText("is using your browser").waitFor();
  await crew.window.getByRole("button", { name: "Hide sidebar" }).click();
  await waitFor(async () => (await mark.count()) === 1, { message: "the sidebar is away" });
  await mark.getByRole("button", { name: "Stop" }).click();
  await mark.waitFor({ state: "detached" });
  assert.match((await agent.crew("tabs", "open", at("/more"), "--browser", "user")).text, /stopped you/);
  await crew.window.getByRole("button", { name: "Show sidebar" }).click();
  await crew.window.getByRole("button", { name: "other", exact: true }).first().click();
  await crew.window.getByRole("menuitemradio", { name: "app" }).click();
  await agent.end();
});

test("a press meant for something else answers no card, and the keys go on in the page once it is stopped", async () => {
  const agent = await agentAtWork(crew, { name: "Early" });
  const opening = agent.crew("tabs", "open", at("/early"), "--browser", "user");
  const button = askOf(crew, "Early").getByRole("button", { name: "Allow", exact: true });
  await button.waitFor();
  const press = () => button.evaluate((node: HTMLElement) => node.click());
  await press();
  await holdsFor(200, async () => (await askOf(crew, "Early").count()) === 1, "it was answered as it came");
  await button.click();
  await opening;
  await stripOf(crew).getByRole("tab", { name: "/early" }).click();
  await holdBar(crew).getByRole("button", { name: "Stop" }).focus();
  await crew.window.keyboard.press("Enter");
  await holdBar(crew).waitFor({ state: "detached" });
  await waitFor(() => crew.window.evaluate(() => document.activeElement?.tagName === "WEBVIEW"), { message: "the page has the keys" });
  await agent.end();
});

// The last one: that dialog keeps the window until it is closed, and nothing here can.
test("a file field they press themself opens the dialog it opens anywhere, also while an agent waits for the page", async () => {
  await allowAll(crew);
  const agent = await agentAtWork(crew, { name: "Waiter" });
  await agent.open(at("/files"));
  await holdBar(crew).getByRole("button", { name: "Take control" }).click();
  await holdBar(crew).getByText("You have control").waitFor();
  await inPage(crew, at("/files"), "pick.click(); 1");
  await waitFor(async () => (await screen()).some((name) => !/^Crew/.test(name)), { message: "their own dialog opens" });
});
