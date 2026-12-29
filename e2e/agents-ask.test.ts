// An agent asks before it uses the person's own browser. The card is in its chat, and in that of whoever started it; answered, it is a row there. A yes is for a
// site, or for any if they say so, lets it and those it starts in for a while, and can be taken back; a no is the agent's to work around; one nobody answers
// waits for as long as its turn does.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { access, agentAtWork, allow, askOf, holdBar } from "./agents.ts";
import { closePages, launchBrowser, openPage, serveWeb, stripOf, type Web } from "./browser.ts";
import { holdsFor, messageField, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;
before(async () => {
  web = await serveWeb();
  crew = await launchBrowser();
});
after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const log = () => crew.window.getByRole("log", { name: "Conversation" });
const row = (name: string, said: string, site = web.host) => log().getByText(`${name} wanted to use ${site}`, { exact: true }).locator("xpath=..").getByText(said);
const light = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name }).getByRole("img", { name: "Waiting for you" });

test("nobody answers and it waits; its turn ends and it is asked no longer", async () => {
  const agent = await agentAtWork(crew, { name: "Quiet" });
  const opening = agent.crew("tabs", "open", at("/a?b=1"), "--browser", "user");
  await askOf(crew, "Quiet").getByText(at("/a?b=1")).waitFor();
  await light("Quiet").waitFor();
  assert.equal(await log().getByText("Working", { exact: true }).count(), 0);
  await holdsFor(1500, async () => (await access(crew)).requests.length === 1 && (await askOf(crew, "Quiet").count()) === 1, "it goes on asking");
  assert.ok(!web.asked.includes("/a"), "nothing opened meanwhile");
  await crew.request("turn_stop", { sessionId: agent.session.id });
  await row("Quiet", "No longer asked").waitFor();
  assert.match((await opening).text, /withdrawn|Stopped|ended/i);
  await light("Quiet").waitFor({ state: "detached" });
  await agent.end();
});

test("a no lasts until they write in that chat again, and a yes until it is taken back", async () => {
  const agent = await agentAtWork(crew, { name: "Asker", kind: "terminal" });
  const refused = agent.crew("tabs", "open", at("/no"), "--browser", "user");
  await askOf(crew, "Asker").getByRole("button", { name: "Deny" }).click();
  assert.match((await refused).text, /Declined by the user/);
  await row("Asker", "Denied").waitFor();
  // For any page of that site, and nothing comes up.
  assert.match((await agent.crew("tabs", "open", at("/no-more"), "--browser", "user")).text, /Declined by the user/);
  assert.equal(await askOf(crew, "Asker").count(), 0);
  await messageField(crew.window).fill("Try again");
  await messageField(crew.window).press("Enter");
  await waitFor(async () => (await messageField(crew.window).textContent())!.trim() !== "Try again", { message: "what they wrote is sent" });
  assert.ok(!web.asked.some((path) => path.startsWith("/no")));
  // Also from a phone, or another window: it is not this one that sends it.
  const again = agent.crew("tabs", "open", at("/no"), "--browser", "user");
  await askOf(crew, "Asker").getByRole("button", { name: "Deny" }).click();
  assert.match((await again).text, /Declined by the user/);
  assert.match((await agent.crew("tabs", "open", at("/no"), "--browser", "user")).text, /Declined by the user/);
  assert.equal(await askOf(crew, "Asker").count(), 0);
  await crew.request("turn_start", { sessionId: agent.session.id, cwd: "", text: "Go on, from the phone", nonce: crypto.randomUUID() });

  const opening = agent.open(at("/yes"));
  await askOf(crew, "Asker").getByText("30 minutes after its last use, 2 hours at most").waitFor();
  // With the focus on the card the keys answer too.
  await askOf(crew, "Asker").getByRole("button", { name: "Allow", exact: true }).and(crew.window.locator(":enabled")).waitFor();
  await askOf(crew, "Asker").focus();
  await waitFor(async () => (await askOf(crew, "Asker").count()) === 0 || (await crew.window.keyboard.press("Enter"), false), { interval: 150, message: "Enter answers, once the card has been there a moment" });
  await opening;
  await row("Asker", "Allowed").waitFor();
  await waitFor(() => messageField(crew.window).evaluate((field) => field === document.activeElement), { message: "the keys go to where one writes" });
  await agent.open(at("/again"));
  assert.equal(await askOf(crew, "Asker").count(), 0, "it is not asked again");

  // Another site is another yes, and the one there is stays.
  const other = `localhost:${web.port}`;
  const elsewhere = agent.crew("tabs", "open", `http://${other}/else`, "--browser", "user");
  await askOf(crew, "Asker").getByText(`On ${other}, as you`, { exact: true }).waitFor();
  assert.ok(!web.asked.includes("/else"));
  await askOf(crew, "Asker").getByRole("button", { name: "Deny" }).click();
  assert.match((await elsewhere).text, /Declined by the user/);
  await agent.open(at("/still"));

  // Taken back, it is stopped wherever it is, until its next turn.
  await log().getByRole("button", { name: /Asker wanted to use 127.*Allowed/ }).click();
  await log().getByRole("button", { name: "Stop allowing it" }).click();
  await waitFor(async () => (await access(crew)).grants.length === 0 && (await holdBar(crew).count()) === 0, { message: "its leave is gone" });
  assert.match((await agent.crew("tabs", "open", at("/more"), "--browser", "user")).text, /stopped you/);
  assert.ok(!web.asked.includes("/more"));
  await agent.end();
});

test("any site, for who wants that", async () => {
  const agent = await agentAtWork(crew, { name: "Rover" });
  const opening = agent.open(at("/one"));
  await askOf(crew, "Rover").getByRole("checkbox", { name: "Any site" }).click();
  await allow(crew, "Rover");
  await opening;
  await row("Rover", "Allowed, any site").waitFor();
  await agent.open(`http://localhost:${web.port}/two`);
  assert.equal(await askOf(crew, "Rover").count(), 0);
  await agent.end();
});

test("the person's own pages: it hears how many there are and no more, until it may", async () => {
  await closePages(crew);
  await openPage(crew, at("/secret-plans"));
  const mine = stripOf(crew).getByRole("tab", { name: "/secret-plans" });
  await mine.waitFor();
  const agent = await agentAtWork(crew, { name: "Reader" });
  const list = async () => (await agent.crew("tabs", "list")).text;
  await waitFor(async () => /The user has 1 tab here/.test(await list()), { message: "it is told there is one" });
  assert.doesNotMatch(await list(), /secret-plans|127\.0\.0\.1|browser:/);
  const tab = `browser:${await crew.window.locator(".pg[data-shown]").getAttribute("data-page")}`;
  const reading = agent.crew("tabs", "snapshot", "--tab", tab);
  await askOf(crew, "Reader").getByText(at("/secret-plans")).waitFor();
  assert.equal(await holdBar(crew).count(), 0, "asking takes nothing from the person");
  await allow(crew, "Reader");
  assert.match((await reading).text, /heading "\/secret-plans"/);
  await mine.click();
  await holdBar(crew).getByText("Reader").waitFor();
  await waitFor(async () => /secret-plans/.test(await list()), { message: "it is told of those of a site it may use" });
  await openPage(crew, `http://localhost:${web.port}/elsewhere`);
  await waitFor(async () => /The user has 1 more, on a site you may not see/.test(await list()), { message: "and still only counted the rest" });
  assert.doesNotMatch(await list(), /elsewhere/);
  await agent.end();
});

test("one that was started by another is asked for in that one's chat, and not in its own", async () => {
  const lead = await agentAtWork(crew, { name: "Lead", autonomy: "auto" });
  const started = await lead.crew("sessions", "delegate", "--model", "claude-sonnet-5-5", "--effort", "low", "--name", "Helper", "--", `!sh '${lead.script("tabs", "open", at("/helper"), "--browser", "user")}'`);
  assert.ok(started.ok, started.text);
  await askOf(crew, "Helper").getByText("Lead", { exact: true }).waitFor();
  const tab = (name: string) => crew.window.getByRole("tablist", { name: "Tabs", exact: true }).getByRole("tab", { name, exact: true });
  await crew.window.locator(".deck-chip:not([data-gone])").click();
  await tab("Helper").and(crew.window.locator("[aria-selected=true]")).waitFor();
  await log().waitFor();
  assert.equal(await askOf(crew, "Helper").count(), 0, "a subagent asks nothing of the person");
  await tab("Lead").click();
  await askOf(crew, "Helper").waitFor();
  // Its own too, at the same time.
  const own = lead.crew("tabs", "open", at("/lead"), "--browser", "user");
  await askOf(crew, "Lead").waitFor();
  assert.equal(await log().getByRole("group", { name: /wants to use your browser/ }).count(), 2);
  await allow(crew, "Helper");
  await waitFor(() => web.asked.includes("/helper"), { message: "the helper's page opens" });
  await row("Helper", "Allowed").waitFor();
  assert.equal(await askOf(crew, "Lead").count(), 1, "a yes for it is none for whoever started it");
  await askOf(crew, "Lead").getByRole("button", { name: "Deny" }).click();
  assert.equal((await own).ok, false);
  await lead.end();
});

test("a crewd that is told never to ask does not open this window", async () => {
  const set = (value: string) => crew.request("settings_set", { key: "browser.user_access", value, scope: "global" });
  const agent = await agentAtWork(crew, { name: "Ruled" });
  await set("never");
  // The window lets go of it as it hears, so what the agent is told is one or the other.
  assert.match((await agent.crew("tabs", "open", at("/never"), "--browser", "user")).text, /browser is off|to use the browser/);
  assert.ok(!web.asked.includes("/never"));
  assert.doesNotMatch((await agent.crew("tabs", "list")).text, /browser:/);
  // The setting is that crewd's. What this window lets in is this window's.
  await set("always");
  const card = askOf(crew, "Ruled");
  let opening = agent.crew("tabs", "open", at("/always"), "--browser", "user");
  await waitFor(async () => {
    if (await card.isVisible()) return true;
    const refused = await Promise.race([opening, new Promise<null>((done) => setTimeout(done, 200, null))]);
    if (refused) opening = agent.crew("tabs", "open", at("/always"), "--browser", "user");
    return false;
  }, { message: "the window is back and asks" });
  await card.getByRole("button", { name: "Deny" }).click();
  assert.match((await opening).text, /Declined by the user/);
  assert.ok(!web.asked.includes("/always"));
  await set("ask");
  await agent.end();
});
