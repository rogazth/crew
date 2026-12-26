// The address field against a web that waits when told to: it says where the page is going while it goes, gives back what was there, offers where the
// person was, and the tab turns for its page alone.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { address, addressIs, bar, goTo, html, inPage, launchBrowser, loaded, openPage, panel, serveWeb, stripIs, tabNamed, type Web } from "./browser.ts";
import { holdsFor, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;

before(async () => {
  web = await serveWeb({ "/host": html("Host", `<iframe src="/frame"></iframe>`), "/garden": html("Growing tomatoes"), "/first": html("First") });
  crew = await launchBrowser();
});

after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const option = (name: RegExp) => crew.window.getByRole("listbox", { name: "Suggestions" }).getByRole("option", { name });
const turning = () => crew.window.locator("[data-tab^='browser:'] svg[aria-label=Working]").count();
const focused = () => address(crew).evaluate((field) => field === document.activeElement);

test("a new page starts with the keys in its address, and shows where it is going until it is there", async () => {
  await openPage(crew, at("/slow/one"));
  await waitFor(() => web.asked.includes("/slow/one"), { message: "the page is asked for" });
  await addressIs(crew, at("/slow/one"));
  await stripIs(crew, `[${web.host}]`);
  assert.equal(await turning(), 1);
  await bar(crew, "Stop").waitFor();
  web.release("/slow/one");
  await stripIs(crew, "[/slow/one]");
  await bar(crew, "Reload").waitFor();
  assert.equal(await turning(), 0);
});

test("one that is stopped leaves the page there was, and its address", async () => {
  await goTo(crew, at("/first"));
  await stripIs(crew, "[First]");
  await goTo(crew, at("/slow/two"));
  await waitFor(() => web.asked.includes("/slow/two"), { message: "the page is asked for" });
  await holdsFor(400, async () => (await address(crew).inputValue()) === at("/slow/two"), "the address goes back before the page has come or been stopped");
  await bar(crew, "Stop").click();
  await addressIs(crew, at("/first"));
  await stripIs(crew, "[First]");
  web.release("/slow/two");
});

test("at rest it says the site alone; with the keys, all of the address is there and selected; Escape gives back what was", async () => {
  await panel(crew).getByText(web.host, { exact: true }).waitFor();
  await address(crew).click();
  const selected = () => address(crew).evaluate((field: HTMLInputElement) => field.value.slice(field.selectionStart!, field.selectionEnd!));
  assert.equal(await selected(), at("/first"));
  await address(crew).fill("something else");
  await address(crew).press("Escape");
  assert.equal(await address(crew).inputValue(), at("/first"));
  assert.equal(await focused(), true);
  await address(crew).press("Escape");
  await waitFor(async () => !(await focused()), { message: "a second Escape gives the keys to the page" });
});

test("where the person was is offered as they type: pointed at it is only lit, and the arrows choose it", async () => {
  await goTo(crew, at("/garden"));
  await stripIs(crew, "[Growing tomatoes]");
  await goTo(crew, at("/host"));
  await stripIs(crew, "[Host]");
  await waitFor(async () => {
    await address(crew).fill("tomatoes");
    return option(/Growing tomatoes/).isVisible();
  }, { message: "a page is found by its title" });

  const row = option(/Growing tomatoes/);
  const box = (await row.boundingBox())!;
  await crew.window.mouse.move(box.x + 20, box.y + 10);
  await crew.window.mouse.move(box.x + 30, box.y + 12);
  await waitFor(async () => (await row.getAttribute("aria-selected")) === "true", { message: "the row is lit" });
  assert.equal(await address(crew).inputValue(), "tomatoes");
  await crew.window.mouse.move(2, 2);
  await address(crew).press("ArrowDown");
  assert.equal(await address(crew).inputValue(), at("/garden"));
  await address(crew).press("Enter");
  await stripIs(crew, "[Growing tomatoes]");
});

test("a site is completed as it is typed, and an open tab is gone to", async () => {
  await address(crew).click();
  await address(crew).press("Backspace");
  await address(crew).pressSequentially("127.0");
  await waitFor(async () => (await address(crew).inputValue()) === web.host, { message: "the site is completed" });
  await address(crew).press("Enter");
  await addressIs(crew, `${web.origin}/`);

  await openPage(crew, at("/first"));
  await stripIs(crew, "/ [First]");
  await goTo(crew, at("/garden"));
  await stripIs(crew, "/ [Growing tomatoes]");
  await crew.window.getByRole("complementary", { name: "Right side" }).getByRole("button", { name: "New tab" }).click();
  await panel(crew).getByRole("option", { name: "Browser" }).click();
  await address(crew).fill("growing");
  await option(/Growing tomatoes.*Open tab/).click();
  // The empty one it was looked for from is gone.
  await stripIs(crew, "/ [Growing tomatoes]");
});

test("words are looked for on the web", async () => {
  // Nothing leaves this machine: the search is answered here.
  await crew.app.evaluate(({ session }) => {
    session.fromPartition("persist:crew-browser").protocol.handle("https", () => new Response("<title>Found</title>", { headers: { "content-type": "text/html" } }));
  });
  await goTo(crew, "how to grow tomatoes");
  await addressIs(crew, "https://www.google.com/search?q=how%20to%20grow%20tomatoes");
  await stripIs(crew, "/ [Found]");
});

test("a frame that loads again leaves the tab still, and the page's own load turns it", async () => {
  await goTo(crew, at("/host"));
  await stripIs(crew, "/ [Host]");
  await loaded(crew, at("/host"));
  await waitFor(async () => (await turning()) === 0, { message: "the tab is still" });
  await inPage(crew, at("/host"), `document.querySelector("iframe").src = "/slow/frame"; 1`);
  await waitFor(() => web.asked.includes("/slow/frame"), { message: "the frame asks again" });
  await holdsFor(800, async () => (await turning()) === 0, "the tab turns for a frame");
  // One that starts while a frame loads gets no start of its own from Chromium.
  await inPage(crew, at("/host"), `location.href = "/slow/next"; 1`);
  await waitFor(async () => (await turning()) === 1, { message: "the tab turns for its page" });
  web.release("/slow/frame");
  web.release("/slow/next");
  await stripIs(crew, "/ [/slow/next]");
  await waitFor(async () => (await turning()) === 0, { message: "the tab is still again" });
  assert.equal(await tabNamed(crew, "/slow/next").count(), 1);
});
