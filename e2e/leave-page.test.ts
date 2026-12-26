// A page with unsaved changes asks before it is left, over itself: by its own link, by the bar, by its reload. Closing its tab and quitting ask nothing.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bar, goTo, html, inPage, keysInPage, launchBrowser, loaded, loadedPages, openPage, over, serveWeb, stripIs, type Web } from "./browser.ts";
import { MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;

before(async () => {
  const held = `<input id="t"><a id="go" href="/next">next</a><form id="f" method="post" action="/sent"><button id="send" name="b" value="1">send</button></form>
    <script>addEventListener("beforeunload", (event) => event.preventDefault())</script>`;
  web = await serveWeb({
    "/form": html("Form", held),
    "/next": html("Next"),
    "/sent": (request, response) => void response.writeHead(200, { "content-type": "text/html" }).end(html(`Sent by ${request.method}`)),
  });
  crew = await launchBrowser();
});

after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const asked = () => over(crew).getByRole("dialog", { name: "Leave this page?" });
const answer = (name: "Leave" | "Stay") => asked().getByRole("button", { name }).click();
/** Chromium lets a page ask only once the person has done something in it. */
async function form() {
  await goTo(crew, at("/form"));
  await loaded(crew, at("/form"));
  await inPage(crew, at("/form"), `document.getElementById("t").focus(); 1`);
  await keysInPage(crew, at("/form"), "h");
}
const press = (id: string) => void inPage(crew, at("/form"), `document.getElementById("${id}").click(); 1`);

test("its own link waits for the answer: it stays, or goes where it was going", async () => {
  await openPage(crew, at("/next"));
  await form();
  press("go");
  await answer("Stay");
  await asked().waitFor({ state: "detached" });
  await stripIs(crew, "[Form]");
  press("go");
  await answer("Leave");
  await stripIs(crew, "[Next]");
});

test("so do what it sends, the address, back and reload", async () => {
  await form();
  press("send");
  await answer("Leave");
  await stripIs(crew, "[Sent by POST]");

  await form();
  await goTo(crew, at("/next"));
  await answer("Leave");
  await stripIs(crew, "[Next]");

  await form();
  await bar(crew, "Back").click();
  await answer("Leave");
  await stripIs(crew, "[Next]");

  await form();
  const loads = web.asked.length;
  await bar(crew, "Reload").click();
  await answer("Leave");
  await waitFor(() => web.asked.length === loads + 1, { message: "it loads again" });
  await stripIs(crew, "[Form]");
});

test("closing its tab asks nothing, and neither does quitting", async () => {
  await form();
  await keysInPage(crew, at("/form"), "w", [MOD === "Meta" ? "meta" : "control"]);
  await waitFor(async () => (await loadedPages(crew)) === 0, { message: "the tab closes" });
  assert.equal(await asked().count(), 0);
  await openPage(crew, at("/next"));
  await form();
  crew = await crew.restart();
  await stripIs(crew, "[Form]");
});
