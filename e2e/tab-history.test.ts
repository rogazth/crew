// Pages close and come back as in a browser: closed, the one it was opened from is on screen again, or its neighbour; reopened, it is in its place with
// its way back. The window's keys work with the keyboard inside a page.
import { after, before, test } from "node:test";
import { address, bar, goTo, html, inPage, keysInPage, launchBrowser, loaded, openPage, over, serveWeb, stripIs, tabNamed, type Web } from "./browser.ts";
import { MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;

before(async () => {
  web = await serveWeb(Object.fromEntries(["one", "two", "three", "four"].map((name) => [`/${name}`, html(name, `<p>needle and needle</p><div style="height:3000px"></div><p>needle</p>`)])));
  crew = await launchBrowser();
  for (const name of ["one", "two", "three", "four"]) {
    await openPage(crew, at(`/${name}`));
    await stripIs(crew, (await names()).replace(/\[.*\]/, `[${name}]`));
  }
});

after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const names = async () => (await import("./browser.ts")).strip(crew);
const mod = MOD === "Meta" ? ("meta" as const) : ("control" as const);
/** A key of the window's, pressed while a page has the keyboard. */
const press = (path: string, key: string, ...more: ("shift" | "control")[]) => keysInPage(crew, at(path), key, [...more.filter((held) => held !== "control"), more.includes("control") ? "control" : mod]);

test("⌘W, ⌘T, ⌘⇧T and ⌃Tab from inside a page", async () => {
  await stripIs(crew, "one two three [four]");
  await press("/four", "Tab", "control");
  await stripIs(crew, "[one] two three four");
  await loaded(crew, at("/one"));
  await press("/one", "Tab", "control", "shift");
  await stripIs(crew, "one two three [four]");
  await tabNamed(crew, "two").click();
  await loaded(crew, at("/two"));
  await goTo(crew, at("/two?later"));
  await loaded(crew, at("/two?later"));
  await press("/two?later", "w");
  await stripIs(crew, "one [three] four");
  await press("/three", "t", "shift");
  await stripIs(crew, "one [two] three four");
  await loaded(crew, at("/two?later"));
  await bar(crew, "Back").click();
  await loaded(crew, at("/two"));
  await press("/two", "t");
  await stripIs(crew, "one two three four [New tab]");
  await crew.window.keyboard.press(`${MOD}+w`);
  await stripIs(crew, "one [two] three four");
});

test("⌘L, ⌘R, ⌘[, ⌘], ⌘+, ⌘0 and ⌘F act on the page", async () => {
  await goTo(crew, at("/two?a"));
  await loaded(crew, at("/two?a"));
  await press("/two?a", "l");
  await waitFor(() => address(crew).evaluate((field) => field === document.activeElement), { message: "⌘L goes to the address" });
  await address(crew).press("Escape");
  await press("/two?a", "[");
  await loaded(crew, at("/two"));
  await press("/two", "]");
  await loaded(crew, at("/two?a"));
  const loads = web.asked.length;
  await press("/two?a", "r");
  await waitFor(() => web.asked.length === loads + 1, { message: "⌘R loads it again" });
  await loaded(crew, at("/two?a"));
  await press("/two?a", "=");
  await waitFor(async () => Math.abs((await inPage<number>(crew, at("/two?a"), "devicePixelRatio"))! - 1.1) < 0.01, { message: "⌘+ makes it larger" });
  await press("/two?a", "0");
  await waitFor(async () => (await inPage(crew, at("/two?a"), "devicePixelRatio")) === 1, { message: "⌘0 puts it back" });

  await press("/two?a", "f");
  const field = over(crew).getByRole("textbox", { name: "Find in page" });
  await field.fill("needle");
  const found = (said: string) => over(crew).getByRole("status").getByText(said, { exact: true }).waitFor();
  await found("1 of 3");
  await field.press("Enter");
  await field.press("Enter");
  await found("3 of 3");
  await waitFor(async () => (await inPage<number>(crew, at("/two?a"), "scrollY"))! > 1000, { message: "it goes to where it is" });
  await field.press("Shift+Enter");
  await found("2 of 3");
  await field.press("Escape");
  await field.waitFor({ state: "detached" });
});

test("closing one opened to be looked at goes back where it was opened from, and any other to its neighbour", async () => {
  await stripIs(crew, "one [two] three four");
  await crew.window.getByRole("complementary", { name: "Right side" }).getByRole("button", { name: "New tab" }).click();
  await stripIs(crew, "one two three four [New tab]");
  await tabNamed(crew, "New tab").click({ button: "middle" });
  await stripIs(crew, "one [two] three four");
  await tabNamed(crew, "one").click();
  await tabNamed(crew, "three").click();
  await tabNamed(crew, "three").click({ button: "middle" });
  await stripIs(crew, "one two [four]");
});
