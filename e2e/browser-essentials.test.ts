// What a page needs from the browser around it: what it downloads, asks and says, over it and in Crew's words; the way back; what its site may use and
// keeps; and why it did not load.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { address, addressIs, bar, goTo, html, inPage, launchBrowser, loaded, openPage, over, pressInPage, serveWeb, stripIs, type Web } from "./browser.ts";
import { externalOpens, waitFor, type Crew } from "./harness.ts";

let crew: Crew;
let web: Web;

before(async () => {
  const file = (name: string, body: string) => (_: unknown, response: import("node:http").ServerResponse) =>
    void response.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${name}"` }).end(body);
  web = await serveWeb({
    "/report.txt": file("report.txt", "report contents\n"),
    "/endless.bin": (_, response) => void response.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="endless.bin"', "content-length": "4000000" }).write(Buffer.alloc(1_000_000)),
    "/secret": (request, response) => {
      const right = request.headers.authorization === `Basic ${Buffer.from("me:pw").toString("base64")}`;
      response.writeHead(right ? 200 : 401, { "content-type": "text/html", ...(!right && { "www-authenticate": 'Basic realm="Staging"' }) }).end(html(right ? "Inside" : "Out"));
    },
    "/opens": html("Opens", `<a id="blank" href="/there" target="_blank">there</a>`),
    "/keeps": (_, response) => void response.writeHead(200, { "content-type": "text/html", "set-cookie": "sid=me; Max-Age=3600" }).end(html("Keeps")),
  });
  crew = await launchBrowser();
  // Downloads ask where to go; a person would press Save.
  await crew.app.evaluate(({ session }, dir) => {
    session.fromPartition("persist:crew-browser").on("will-download", (_event, item) => item.setSavePath(`${dir}/${item.getFilename()}`));
  }, crew.home);
});

after(async () => {
  await crew?.close();
  await web?.close();
});

const at = (path: string) => web.origin + path;
const card = (name: string | RegExp) => over(crew).getByRole("dialog", { name });
const popup = (name: string) => crew.window.getByRole("dialog", { name });
const title = (path: string) => inPage<string>(crew, at(path), "document.title");
/** Runs in a page and does not wait: what it asks waits for the person. */
const start = (path: string, code: string) => void inPage(crew, at(path), `void (async () => { ${code} })(); 1`);

test("a download shows in the bar as it comes, is cancelled, and says where it went", async () => {
  await openPage(crew, at("/files"));
  await loaded(crew, at("/files"));
  assert.equal(await bar(crew, "Downloads").count(), 0);
  start("/files", `location.href = "/endless.bin"`);
  await bar(crew, "Downloads").click();
  await popup("Downloads").getByText("1.0 MB of 4.0 MB").waitFor();
  await popup("Downloads").getByRole("button", { name: "Cancel endless.bin" }).click();
  await popup("Downloads").getByText("Cancelled").waitFor();

  start("/files", `location.href = "/report.txt"`);
  await popup("Downloads").getByRole("button", { name: "Show in folder" }).waitFor();
  assert.equal(await readFile(path.join(crew.home, "report.txt"), "utf8"), "report contents\n");
  // A press inside a page never reaches the window, and what floats over it closes all the same.
  await pressInPage(crew, at("/files"));
  await popup("Downloads").waitFor({ state: "detached" });
  await bar(crew, "Downloads").click();
  await popup("Downloads").getByRole("button", { name: "Clear" }).click();
  await bar(crew, "Downloads").waitFor({ state: "detached" });
});

test("what a site asks to use is one card over its page, and the answer is kept with the site, where it can be changed", async () => {
  const ask = `navigator.geolocation.getCurrentPosition(() => { document.title = "yes"; }, (error) => { document.title = "no " + error.code; })`;
  start("/files", ask);
  await card(`${web.host} wants to know your location`).getByRole("button", { name: "Block" }).click();
  await stripIs(crew, "[no 1]");
  await goTo(crew, at("/other"));
  await stripIs(crew, "[/other]");
  start("/other", ask);
  await stripIs(crew, "[no 1]");
  assert.equal(await over(crew).getByRole("dialog").count(), 0, "it is not asked again");

  await crew.window.getByRole("button", { name: "About this site" }).click();
  const location = popup("About this site").getByRole("combobox", { name: "Location" });
  assert.equal((await location.innerText()).trim(), "Block");
  await location.click();
  await crew.window.getByRole("option", { name: "Ask" }).click();
  await crew.window.keyboard.press("Escape");
  start("/other", ask);
  await card(/know your location/).waitFor();
  // Escape is no this once.
  await card(/know your location/).getByRole("button", { name: "Block" }).press("Escape");
  await stripIs(crew, "[no 1]");
});

test("alert, confirm and prompt are asked over the page, which waits, and may be told to stop", async () => {
  await goTo(crew, at("/says"));
  await loaded(crew, at("/says"));
  start("/says", `alert("Saved"); const sure = confirm("Delete it?"); const name = prompt("Its name?", "Ana"); document.title = sure + " " + name;`);
  await card(`${web.host} says`).getByText("Saved").waitFor();
  await crew.window.keyboard.press("Enter");
  await card(`${web.host} says`).getByText("Delete it?").waitFor();
  await crew.window.keyboard.press("Enter");
  const name = card(`${web.host} says`).getByRole("textbox", { name: "Its name?" });
  assert.equal(await name.inputValue(), "Ana");
  await name.fill("Eva");
  await name.press("Enter");
  await stripIs(crew, "[true Eva]");

  start("/says", `const sure = confirm("Again?"); for (let i = 0; i < 50; i++) alert(i); document.title = "over " + sure;`);
  await card(`${web.host} says`).getByRole("checkbox", { name: "Keep this page from asking again" }).click();
  await crew.window.keyboard.press("Escape");
  await stripIs(crew, "[over false]");
});

test("a page behind a password is signed in to, and one that is not is let be", async () => {
  await goTo(crew, at("/secret"));
  const sign = card(`Sign in to ${web.host}`);
  await sign.getByRole("textbox", { name: "Username" }).fill("me");
  await sign.getByRole("textbox", { name: "Password" }).fill("pw");
  await crew.window.keyboard.press("Enter");
  await stripIs(crew, "[Inside]");
});

test("another app's link is asked about", async () => {
  await crew.app.evaluate(({ app }) => {
    app.getApplicationNameForProtocol = (url) => (url.startsWith("zoommtg:") ? "Zoom" : "");
  });
  await goTo(crew, at("/meet"));
  await loaded(crew, at("/meet"));
  start("/meet", `location.href = "zoommtg://join/1"`);
  await card("Open Zoom?").getByRole("button", { name: "Open", exact: true }).click();
  await waitFor(async () => (await externalOpens(crew)).some((url) => url.startsWith("zoommtg:")), { message: "it goes to the app" });
});

test("a page it opens comes beside it with the keys, and one opened behind stays behind", async () => {
  await goTo(crew, at("/opens"));
  await loaded(crew, at("/opens"));
  // One opens for a press in the page, a moment ago at most.
  await pressInPage(crew, at("/opens"), 200, 300);
  start("/opens", `document.getElementById("blank").click()`);
  await stripIs(crew, "Opens [/there]");
  await waitFor(() => crew.window.evaluate(() => document.activeElement?.tagName === "WEBVIEW"), { message: "the page has the keys" });
  await crew.window.keyboard.press("Shift+Tab").catch(() => {});
  await crew.window.getByRole("tab", { name: "Opens" }).click();
  await crew.app.evaluate(({ webContents }, url) => {
    const guest = webContents.getAllWebContents().find((contents) => contents.getURL() === url)!;
    const modifiers = [process.platform === "darwin" ? "meta" : "control"] as ("meta" | "control")[];
    for (const type of ["mouseDown", "mouseUp"] as const) guest.sendInputEvent({ type, x: 30, y: 32, button: "left", clickCount: 1, modifiers });
  }, at("/opens"));
  await stripIs(crew, "[Opens] /there /there");
  await crew.window.getByRole("tab", { name: "/there" }).last().click({ button: "middle" });
  await crew.window.getByRole("tab", { name: "/there" }).last().click({ button: "middle" });
});

test("back and forward go page by page, and to any of them from the held button", async () => {
  await goTo(crew, at("/a"));
  await stripIs(crew, "[/a]");
  await goTo(crew, at("/b"));
  await stripIs(crew, "[/b]");
  await bar(crew, "Back").click();
  await stripIs(crew, "[/a]");
  await bar(crew, "Forward").click();
  await stripIs(crew, "[/b]");
  const back = (await bar(crew, "Back").boundingBox())!;
  await crew.window.mouse.move(back.x + 10, back.y + 10);
  await crew.window.mouse.down();
  await crew.window.getByRole("menuitem", { name: "Opens" }).waitFor();
  await crew.window.mouse.up();
  assert.deepEqual((await crew.window.getByRole("menuitem").allInnerTexts()).slice(0, 3), ["/a", "Opens", "/meet"]);
  await crew.window.getByRole("menuitem", { name: "Opens" }).click();
  await stripIs(crew, "[Opens]");
});

test("zoom is the site's, and stays with it", async () => {
  await goTo(crew, at("/a"));
  await loaded(crew, at("/a"));
  await bar(crew, "More").click();
  await crew.window.getByRole("menuitem", { name: "Larger" }).click();
  await crew.window.getByRole("menuitem", { name: "Larger" }).click();
  await crew.window.getByRole("menuitem", { name: "Actual size" }).getByText("125%").waitFor();
  await crew.window.keyboard.press("Escape");
  await goTo(crew, at("/b"));
  await loaded(crew, at("/b"));
  await waitFor(async () => Math.abs((await inPage<number>(crew, at("/b"), "devicePixelRatio"))! - 1.25) < 0.01, { message: "the site's other pages have it too" });
  await bar(crew, "More").click();
  await crew.window.getByRole("menuitem", { name: "Actual size" }).click();
  await crew.window.keyboard.press("Escape");
  await waitFor(async () => (await inPage<number>(crew, at("/b"), "devicePixelRatio")) === 1, { message: "and back" });
});

test("what a site keeps is cleared from its card, and what was visited from the menu", async () => {
  await goTo(crew, at("/keeps"));
  await loaded(crew, at("/keeps"));
  await inPage(crew, at("/keeps"), `localStorage.kept = "1"`);
  await goTo(crew, at("/plain"));
  await loaded(crew, at("/plain"));
  const kept = () => inPage<string>(crew, at("/plain"), `document.cookie + " " + (localStorage.kept ?? "")`);
  assert.equal(await kept(), "sid=me 1");
  await crew.window.getByRole("button", { name: "About this site" }).click();
  await popup("About this site").getByRole("button", { name: "Clear this site’s data" }).click();
  await popup("About this site").getByRole("button", { name: "Clear", exact: true }).click();
  await waitFor(async () => (await kept()) === " ", { message: "it keeps nothing" });
  await crew.window.keyboard.press("Escape");

  await bar(crew, "More").click();
  await crew.window.getByRole("menuitem", { name: "History" }).click();
  await crew.window.getByRole("region", { name: "History" }).getByRole("button", { name: "Keeps", exact: true }).waitFor();
  await crew.window.getByRole("tab", { name: "History" }).click({ button: "middle" });
  await bar(crew, "More").click();
  await crew.window.getByRole("menuitem", { name: "Clear browsing data" }).click();
  await popup("Clear browsing data").getByRole("button", { name: "Clear", exact: true }).click();
  await popup("Clear browsing data").waitFor({ state: "detached" });
  assert.deepEqual(await crew.request("browser_history_suggest", { text: "", limit: 10 }), []);
});

test("why a page did not load is said in its place, and it is tried again there", async () => {
  const gone = await serveWeb();
  const url = `${gone.origin}/x`;
  await gone.close();
  await goTo(crew, url);
  await over(crew).getByText(`Nothing answers at ${gone.host}`).waitFor();
  await addressIs(crew, url);
  await goTo(crew, "http://nowhere.invalid/");
  await over(crew).getByText("Could not find nowhere.invalid").waitFor();
  await bar(crew, "Back").click();
  await over(crew).getByText(`Nothing answers at ${gone.host}`).waitFor();
  await bar(crew, "Back").click();
  await over(crew).getByRole("alert").waitFor({ state: "detached" });

  await goTo(crew, at("/ends"));
  await loaded(crew, at("/ends"));
  const crash = () => crew.app.evaluate(({ webContents }, url) => webContents.getAllWebContents().find((contents) => contents.getURL() === url)?.forcefullyCrashRenderer(), at("/ends"));
  await crash();
  // A process that ends once comes back by itself.
  await waitFor(() => web.asked.filter((path) => path === "/ends").length === 2, { message: "it loads again" });
  await loaded(crew, at("/ends"));
  await crash();
  await over(crew).getByText("This page stopped working").waitFor();
  await over(crew).getByRole("button", { name: "Reload" }).click();
  await loaded(crew, at("/ends"));
  await over(crew).getByRole("alert").waitFor({ state: "detached" });
  assert.equal(await title("/ends"), "/ends");
  assert.equal(await address(crew).inputValue(), at("/ends"));
});
