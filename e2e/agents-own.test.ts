// An agent browses in its own browser, in crewd, where nobody sees it. Its chat says so in the tray, while it has pages there: their names, what one looks like
// now, closing it, and bringing it to the person's own browser, signed in as the agent was.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AgentBrowserTabs } from "../src/lib/protocol.ts";
import { agentAtWork, type Agent } from "./agents.ts";
import { addressIs, html, inPage, launchBrowser, loaded, openPage, over, serveWeb, stripIs, stripOf, type Web } from "./browser.ts";
import { holdsFor, waitFor, type Crew } from "./harness.ts";

/** Chrome may be downloaded for it on first use. */
const FIRST_MS = 5 * 60_000;

let crew: Crew;
let web: Web;
let agent: Agent;
/** The cookies each request for /account came with. */
const came: string[] = [];

before(async () => {
  const signs = (who: string) => (_: unknown, response: import("node:http").ServerResponse) => void response.writeHead(200, { "content-type": "text/html", "set-cookie": `sid=${who}; Path=/; HttpOnly` }).end(html(`In as ${who}`));
  web = await serveWeb({
    "/one": html("One"),
    "/two": html("Two"),
    "/login": signs("agent"),
    "/my-login": signs("person"),
    "/account": (request, response) => {
      came.push(request.headers.cookie ?? "");
      response.writeHead(200, { "content-type": "text/html" }).end(html("Account"));
    },
  });
  crew = await launchBrowser();
  agent = await agentAtWork(crew, { name: "Scout" });
});
after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const chip = () => crew.window.getByRole("button", { name: "Pages in its own browser" });
const list = () => crew.window.getByRole("dialog", { name: "Pages in its own browser" });
const pages = async () => (await crew.request<AgentBrowserTabs>("agent_browser_tabs")).tabs;
const opens = async (url: string) => {
  const { ok, text } = await agent.crew("tabs", "open", url);
  assert.ok(ok, text);
  return /agent:[\w-]+/.exec(text)![0];
};

test("the tray has its pages while there are any, and a picture of one only while it is looked at", { timeout: FIRST_MS }, async () => {
  assert.equal(await chip().count(), 0);
  await opens(at("/one"));
  await chip().getByText("One").waitFor();
  await opens(at("/two"));
  await chip().getByText("Its pages").waitFor();
  await stripIs(crew, "[New tab]");

  const asked = async () => (await crew.app.evaluate(() => 0), frames.filter((frame) => frame.includes("agent_browser_preview")).length);
  const frames: string[] = [];
  crew.window.on("websocket", (socket) => socket.on("framesent", ({ payload }) => void frames.push(String(payload))));
  await crew.reload();
  await chip().click();
  assert.deepEqual((await list().getByRole("button", { expanded: false }).allInnerTexts()).map((text) => text.split("\n")[0]), ["Two", "One"]);
  assert.equal(await asked(), 0, "none is taken before one is asked for");
  await list().getByRole("button", { name: /^One/ }).click();
  await list().getByRole("img", { name: "One, now" }).waitFor();
  await waitFor(async () => (await asked()) >= 3, { message: "it goes on while it is on screen" });
  await crew.window.keyboard.press("Escape");
  await list().waitFor({ state: "detached" });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const then = await asked();
  await holdsFor(3500, async () => (await asked()) === then, "it went on once closed");

  await chip().click();
  await list().getByRole("button", { name: /^One/ }).click();
  await list().getByRole("button", { name: "Close", exact: true }).click();
  await waitFor(async () => (await pages()).length === 1, { message: "it closes" });
  await list().getByRole("button", { name: /^Two/ }).click();
  await list().getByRole("button", { name: "Close", exact: true }).click();
  await chip().waitFor({ state: "detached" });
});

test("one it hands over comes in front, signed in as it was, and where the person was signed in already theirs stays", async () => {
  await opens(at("/login"));
  await agent.crew("tabs", "navigate", at("/account"));
  assert.match(came.at(-1)!, /sid=agent/);
  await chip().click();
  await list().getByRole("button", { name: /^Account/ }).click();
  await list().getByRole("button", { name: "Open in my browser" }).click();
  await addressIs(crew, at("/account"));
  await stripIs(crew, "[Account]");
  assert.match(came.at(-1)!, /sid=agent/);
  await chip().waitFor({ state: "detached" });
  assert.equal(await over(crew).getByRole("group", { name: "Who uses this page" }).count(), 0, "it is the person's");

  // Another name for the same place, so its cookies are its own.
  const site = web.origin.replace("127.0.0.1", "localhost");
  await openPage(crew, `${site}/my-login`);
  await loaded(crew, `${site}/my-login`);
  await opens(`${site}/login`);
  await agent.crew("tabs", "navigate", `${site}/account`);
  await chip().click();
  await list().getByRole("button", { name: /^Account/ }).click();
  await list().getByRole("button", { name: "Open in my browser" }).click();
  await addressIs(crew, `${site}/account`);
  await over(crew).getByText("You were already signed in to this site, so the agent's session was not applied.").waitFor();
  assert.match(came.at(-1)!, /sid=person/);
  assert.equal(await stripOf(crew).getByRole("tab").count(), 3);
  assert.equal(await inPage(crew, `${site}/account`, "document.title"), "Account");
});
