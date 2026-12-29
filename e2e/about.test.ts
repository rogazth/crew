// Which version this is, and one that comes: said at the foot of the sidebar once only a restart is left, and in Settings' About all the way. Main is
// acted out where it would go to GitHub or replace the app; what it says goes by its own channels. With E2E_SHOTS=<dir> it leaves pictures.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { AppInfo } from "../src/lib/appInfo.ts";
import type { Process } from "../src/lib/protocol.ts";
import type { PublishedRelease, ReleaseList, UpdatePhase } from "../src/lib/update.ts";
import { sections, settings } from "./connectors.ts";
import { externalOpens, launchCrew, waitFor, type Crew } from "./harness.ts";
import { startService } from "./notices.ts";
import { openPhone } from "./phone.ts";

const SHOTS = process.env.E2E_SHOTS;
const APP: AppInfo = { version: "0.13.1", commit: "c8fc9579aabbccdd", arch: "arm64", electron: "39.1.0", chrome: "142.0", node: "22.1", os: "macOS 15.2", crewd: "0.13.1", release: true };
const offer = { version: "0.14.0", current: "0.13.1", size: 48_000_000, date: null, notes: [] };
const release = (version: string, notes: PublishedRelease["notes"]): PublishedRelease => ({ version, date: "2026-12-18T10:00:00Z", url: `https://github.com/rogazth/crew/releases/tag/v${version}`, notes });
const PUBLISHED: ReleaseList = { releases: [release("0.13.1", [{ kind: "fixed", text: "Keep the tab" }]), release("0.13.0", [{ kind: "new", text: "Name a tab" }]), release("0.8.0", [])], stale: false };

let crew: Crew;
type Acted = { checks: number; restarts: number };

before(async () => {
  crew = await launchCrew();
});
after(() => crew?.close());

/** Main, as it is in the app that was installed. */
const actOut = (app: AppInfo) =>
  crew.app.evaluate(
    ({ ipcMain }, { app, published }) => {
      const acted = ((globalThis as { acted?: Acted }).acted = { checks: 0, restarts: 0 });
      const answer = (channel: string, act: () => unknown) => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, act);
      };
      answer("app:info", () => app);
      answer("app:licenses", () => "It is not there");
      answer("update:releases", () => published);
      answer("update:current", () => ({ phase: "idle", checkedAt: null }));
      answer("update:check", () => void acted.checks++);
      answer("update:restart", () => void acted.restarts++);
    },
    { app, published: PUBLISHED },
  );
const acted = () => crew.app.evaluate(() => (globalThis as { acted?: Acted }).acted!);
const says = (phase: UpdatePhase) => crew.app.evaluate(({ BrowserWindow }, state) => BrowserWindow.getAllWindows()[0]!.webContents.send("update:state", state), { ...phase, checkedAt: Date.now() });

const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const about = () => settings(crew).getByRole("region", { name: "About" });
const button = (name: string) => about().getByRole("button", { name, exact: true });
const asks = () => crew.window.getByRole("dialog", { name: "Restart to update?" });
const reads = (text: string | RegExp) => about().getByText(text).waitFor();

async function shot(name: string) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(300);
    // Taken by main: over Settings, Playwright's own waits for a frame that never comes under Xvfb.
    const png = await crew.app.evaluate(async ({ BrowserWindow }) => {
      const { webContents } = BrowserWindow.getAllWindows()[0]!;
      for (let times = 0; times < 3; times++) {
        webContents.invalidate();
        await webContents.capturePage();
        await new Promise((next) => setTimeout(next, 120));
      }
      return (await webContents.capturePage()).toPNG().toString("base64");
    });
    await writeFile(path.join(SHOTS, `about-${name}-${colorScheme}.png`), png, "base64");
  }
  await crew.window.emulateMedia({ colorScheme: null });
}

test("a build made here says so, and offers no update", async () => {
  await actOut({ ...APP, release: false });
  await crew.reload();
  await sidebar().getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "About", exact: true }).click();
  await reads("local build");
  // The menu's check takes it to About, where it has nothing to add.
  await says({ phase: "unpackaged" });
  await button("Copy build details").waitFor();
  assert.equal(await button("Check for updates").count(), 0);
  await crew.window.keyboard.press("Escape");
  await settings(crew).waitFor({ state: "detached" });
});

test("the menu's check goes to About, which says how it goes and what came of it", async () => {
  await actOut(APP);
  await crew.reload();
  await sidebar().getByRole("button", { name: "Settings", exact: true }).waitFor();
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.send("update:show"));
  await about().waitFor();
  await says({ phase: "checking" });
  await waitFor(async () => (await button("Check for updates").getAttribute("aria-busy")) === "true", { message: "it waits in the button" });
  await says({ phase: "latest", version: "0.13.1" });
  await reads(/^Up to date, checked today at/);
  await button("Check for updates").click();
  await waitFor(async () => (await acted()).checks === 1, { message: "main is asked" });
  await says({ phase: "checking" });
  await says({ phase: "error", message: "https://github.com answered 404" });
  await reads("Couldn’t check for updates");
  assert.equal(await about().getByText("404").count(), 0);
  await button("Try again").waitFor();
  await says({ phase: "downloading", offer, received: 24_000_000, total: 48_000_000 });
  await reads("Downloading 0.14.0");
  await says({ phase: "error", message: "The checksum does not match" });
  await reads("The update couldn’t be downloaded");
});

test("what came with each version, and the ways out", async () => {
  await reads("Keep the tab");
  assert.equal(await about().getByText("Name a tab").count(), 0);
  await button("0.13.0").click();
  await reads("Name a tab");
  await button("0.8.0").click();
  await reads("No notes");
  await button("Report a problem").click();
  await waitFor(async () => (await externalOpens(crew)).some((url) => url.includes("/issues/new")), { message: "GitHub opens" });
  const report = new URL((await externalOpens(crew)).find((url) => url.includes("/issues/new"))!).searchParams.get("body")!;
  assert.match(report, /Version 0\.13\.1\nCommit c8fc9579/);
  assert.ok(!report.includes(crew.home) && !report.includes(crew.workspaces[0]!.name), "it says nothing of whose it is");
  await button("Licenses").click();
  await reads("The file couldn’t be opened");
});

test("once it is ready the sidebar says so, and a restart says first what it cuts", async () => {
  await crew.window.keyboard.press("Escape");
  await settings(crew).waitFor({ state: "detached" });
  assert.equal(await sidebar().getByText("Update ready").count(), 0);
  await says({ phase: "ready", offer });
  await sidebar().getByText("Update ready").waitFor();
  const restart = sidebar().getByRole("button", { name: "Restart", exact: true });

  const made = await crew.request<Process>("process_create", { workspaceId: crew.workspaces[0]!.id, name: "Web", command: "sleep 600", cwd: "", env: {}, autoRestart: false });
  await startService((method, params) => crew.request(method, params), made);
  await restart.click();
  await asks().getByText("A service stops, and won’t start again by itself.").waitFor();
  await shot("ask");
  await crew.window.keyboard.press("Escape");
  await asks().waitFor({ state: "detached" });
  assert.equal((await acted()).restarts, 0, "Escape restarts nothing");
  await restart.click();
  await asks().getByRole("button", { name: "Restart now" }).click();
  await waitFor(async () => (await acted()).restarts === 1, { message: "it restarts" });

  await crew.request("process_stop", { workspaceId: made.workspaceId, id: made.id });
  await sidebar().getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "About", exact: true }).click();
  await reads("0.14.0 is ready, and installs when you quit");
  await shot("ready");
  // With nothing at work there is nothing to ask.
  await button("Restart to update").click();
  await waitFor(async () => (await acted()).restarts === 2, { message: "it restarts at once" });
});

test("on a phone it is the same page, with the version of its machine and nothing of the app's own", async () => {
  const { page: phone, errors, close } = await openPhone(crew);
  try {
    let published: ReleaseList | null = null;
    await phone.route("**/__crew/releases", (route) => (published ? route.fulfill({ json: published }) : route.continue()));
    const on = (name: string) => phone.getByRole("button", { name, exact: true });
    await on("Settings").tap();
    await phone.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "About", exact: true }).tap();
    await phone.getByText(/^Version \d+\.\d+\.\d+/).waitFor();
    // A host from before this has no versions to give.
    await phone.getByText("The versions couldn’t be read.").waitFor();
    published = PUBLISHED;
    await on("Try again").tap();
    await phone.getByText("Keep the tab").waitFor();
    for (const name of ["Check for updates", "Restart to update", "Copy build details", "Licenses"]) assert.equal(await on(name).count(), 0, name);
    if (SHOTS) await phone.screenshot({ path: path.join(SHOTS, "about-phone.png") });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
