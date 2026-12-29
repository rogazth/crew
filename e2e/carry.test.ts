// Files that are carried: from the tree to a chat, a bot and a terminal, several at once, behind another tab, and out of the window, from here and from
// another machine. What the system does with them is not seen here: main hands over what it would be given.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { addRemote, launchCrew, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { goToMachine, openTerminal, terminalOn } from "./terminals.ts";

let crew: Crew;
let remote: RemoteDaemon | undefined;

const strip = (side: "middle" | "right" = "right") => crew.window.getByRole("tablist", { name: side === "right" ? "Right side tabs" : "Tabs", exact: true });
const page = (side: "middle" | "right" = "right") => crew.window.getByRole("tabpanel", { name: side === "right" ? "Open tab on the right side" : "Open tab", exact: true });
const tab = (name: string, side: "middle" | "right" = "right") => strip(side).getByRole("tab", { name, exact: true });
const row = (name: string) => page().getByRole("treeitem", { name, exact: true });
const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const attached = (side: "middle" | "right" = "middle") => page(side).getByRole("listitem").filter({ has: crew.window.getByRole("button", { name: /^Remove / }) });
const over = () => crew.window.getByRole("status").filter({ hasText: /^Drop to/ });
const notice = (text: string | RegExp) => crew.window.getByRole("dialog").or(crew.window.getByRole("alertdialog")).filter({ hasText: text });

type At = { x: number; y: number };
const middleOf = async (on: Locator): Promise<At> => {
  const box = (await on.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const move = ({ x, y }: At, steps = 6) => crew.window.mouse.move(x, y, { steps });
/** Presses on something and pulls it to another place, with the button still down. */
async function pull(from: Locator, to: Locator | At) {
  // By its name, at its left: a row is wide.
  const box = (await from.boundingBox())!;
  await move({ x: box.x + Math.min(60, box.width / 2), y: box.y + box.height / 2 }, 1);
  await crew.window.mouse.down();
  await move("x" in to ? to : await middleOf(to));
}
const letGo = () => crew.window.mouse.up();
const PAST: At = { x: -30, y: 300 };

/** Files of the system's own, held over the window: what a page can't make is made by the browser's own hand. */
async function fromOutside(files: string[], { x, y }: At, drop = true) {
  const session = await crew.window.context().newCDPSession(crew.window);
  const held = { x, y, data: { items: [], files, dragOperationsMask: 1 } };
  await session.send("Input.dispatchDragEvent", { type: "dragEnter", ...held });
  await session.send("Input.dispatchDragEvent", { type: "dragOver", ...held });
  if (drop) await session.send("Input.dispatchDragEvent", { type: "drop", ...held });
  return () => session.send("Input.dispatchDragEvent", { type: "dragCancel", ...held });
}

/** What main was asked to hand to the system. */
const handed = () => crew.app.evaluate(() => (globalThis as unknown as { handed: string[][] }).handed);
const standIn = () =>
  crew.app.evaluate(({ BrowserWindow }) => {
    const all: string[][] = ((globalThis as unknown as { handed: string[][] }).handed = []);
    BrowserWindow.getAllWindows()[0]!.webContents.startDrag = ({ files }) => void all.push(files ?? []);
  });
/** The other machine answers this much later. */
const slow = (ms: number) =>
  crew.app.evaluate(({ net }, ms) => {
    const kept = globalThis as unknown as { fetched?: typeof net.fetch };
    const real = (kept.fetched ??= net.fetch.bind(net));
    net.fetch = async (input, init) => {
      if (init?.method !== "HEAD") await new Promise((done) => setTimeout(done, ms));
      return real(input, init);
    };
  }, ms);

async function shot(name: string) {
  const to = process.env.E2E_SHOTS;
  if (!to) return;
  await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive());
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(250);
    await crew.window.screenshot({ path: path.join(to, `carry-${name}-${colorScheme}.png`) });
  }
  await crew.window.emulateMedia({ colorScheme: null });
}

const make = (name: string, kind: "bot" | "terminal" = "terminal") => crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind, name, provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });

before(async () => {
  crew = await launchCrew({ repos: [{ name: "garden", files: { "README.md": "# Garden\n", "beds.csv": "Zone,Beds\nNorth,4\n", "plan.ts": "export {};\n", "zones/north.md": "north\n" } }] });
  crew.window.setDefaultTimeout(10_000);
  // What the pointer carries is drawn frame by frame, and a hidden window has none on Linux.
  if (process.platform === "linux") await crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((window) => window.showInactive()));
  await make("Watering");
  await make("Ledger", "bot");
  await crew.reload();
  await standIn();
  await sidebar().getByRole("button", { name: "Watering", exact: true }).click();
  await page("middle").getByRole("form", { name: "Message" }).waitFor();
  await strip().getByRole("tab", { name: "New tab" }).click();
  await page().getByRole("option", { name: "Files" }).click();
  await row("README.md").waitFor();
});
after(async () => {
  await remote?.stop();
  await crew?.close();
});

test("a file of the tree is attached to the chat it is let go on, and Escape gives it up", async () => {
  await pull(row("README.md"), page("middle"));
  await over().filter({ hasText: /^Drop to attach$/ }).waitFor();
  await shot("lifted");
  await crew.window.keyboard.press("Escape");
  await over().waitFor({ state: "detached" });
  await letGo();
  assert.equal(await attached().count(), 0);
  assert.equal(await tab("README.md").count(), 0, "nor was it opened");

  await pull(row("README.md"), page("middle"));
  await letGo();
  await attached().filter({ hasText: "README.md" }).waitFor();
  await waitFor(async () => (await crew.window.locator(".drop-over, .held-box").count()) === 0, { message: "nothing stays behind" });
  assert.equal(await page("middle").getByRole("log", { name: "Conversation" }).getByText(/\.(?:md|csv)/).count(), 0, "nothing was sent");
});

test("those that are chosen go together, and one that is not goes alone", async () => {
  await row("beds.csv").click({ modifiers: ["Control"] });
  await row("plan.ts").click({ modifiers: ["Shift"] });
  assert.equal(await page().locator("[data-picked]").count(), 2);
  await pull(row("plan.ts"), page("middle"));
  await over().filter({ hasText: "Drop to attach 2 files" }).waitFor();
  await shot("several");
  await letGo();
  await waitFor(async () => (await attached().count()) === 3, { message: "both are attached" });
  await page().getByRole("tree").press("Escape");
  assert.equal(await page().locator("[data-picked]").count(), 0);
});

test("let go on a bot, its chat opens with it attached and nothing is sent", async () => {
  await pull(row("beds.csv"), sidebar().getByRole("button", { name: "Ledger", exact: true }));
  await crew.window.getByRole("status").filter({ hasText: "Attach in its chat" }).waitFor();
  await shot("bot");
  await letGo();
  await tab("Ledger", "middle").waitFor();
  await waitFor(async () => (await attached().allInnerTexts()).join().includes("beds.csv"), { message: "it is in its composer" });
  assert.equal(await page("middle").getByRole("log", { name: "Conversation" }).getByText(/\.(?:md|csv)/).count(), 0, "nothing was sent");
});

test("what comes from outside is attached to the chat under it, and a folder by its path", async () => {
  await tab("Watering", "middle").click();
  const before = await attached().count();
  const papers = path.join(crew.root, "papers");
  await mkdir(path.join(papers, "Contracts"), { recursive: true });
  const files = ["quote.pdf", "photo.png"].map((name) => path.join(papers, name));
  for (const file of files) await writeFile(file, "x");
  const at = await middleOf(page("middle"));
  const cancel = await fromOutside(files, at, false);
  await over().filter({ hasText: "Drop to attach 2 files" }).waitFor();
  assert.equal(await crew.window.locator(".drop-over").count(), 1);
  await shot("outside");
  await cancel();
  await crew.window.mouse.move(at.x + 5, at.y);
  await over().waitFor({ state: "detached" });
  assert.equal(await attached().count(), before, "given up, nothing is");
  await fromOutside(files, at);
  await waitFor(async () => (await attached().count()) === before + 2, { message: "both are attached" });
  await fromOutside([path.join(papers, "Contracts")], at);
  await attached().filter({ hasText: "Contracts" }).waitFor();
});

test("a tab opens when a file is held on it, and a terminal takes its path", async () => {
  await pull(row("plan.ts"), tab("Watering", "middle"));
  await waitFor(async () => (await tab("Watering", "middle").getAttribute("aria-selected")) === "true", { message: "its tab opens" });
  await crew.window.keyboard.press("Escape");
  await letGo();
  await openTerminal(crew, "middle");
  await pull(row("plan.ts"), terminalOn(crew, "middle"));
  await over().filter({ hasText: "Drop to type its path" }).waitFor();
  await letGo();
  await waitFor(async () => (await terminalOn(crew, "middle").locator(".xterm-rows").innerText()).replace(/\s/g, "").includes("garden/plan.ts"), { message: "its path is typed" });
});

test("out of the window the system has it as it is, and the next click is the person's", async () => {
  await pull(row("README.md"), PAST);
  await waitFor(async () => (await handed()).length === 1, { message: "it is handed over" });
  assert.deepEqual(await handed(), [[path.join(crew.root, "repos/garden/README.md")]]);
  // The system says nothing of the release: the first the window sees is the pointer with no button down.
  await letGo();
  await row("beds.csv").click();
  await tab("beds.csv").waitFor();
});

test("a file's tab goes out as its file", async () => {
  await standIn();
  await pull(tab("beds.csv"), PAST);
  await waitFor(async () => (await handed()).length === 1, { message: "it is handed over" });
  assert.deepEqual(await handed(), [[path.join(crew.root, "repos/garden/beds.csv")]]);
  await letGo();
  assert.equal(await tab("beds.csv").count(), 1, "its tab is where it was");
});

test("a file carried to the other side opens there, and not where it comes from", async () => {
  const papers = path.join(crew.root, "notes");
  await mkdir(papers, { recursive: true });
  const files = ["minutes.md", "totals.csv"].map((name) => path.join(papers, name));
  for (const file of files) await writeFile(file, "a,b\n");
  await sidebar().getByRole("button", { name: "Library", exact: true }).click();
  await page("middle").getByLabel("Files to add").first().setInputFiles(files);
  const card = (name: string) => page("middle").getByRole("button", { name: new RegExp(`^Open ${name}(, selected)?$`) });
  await card("minutes.md").waitFor();

  await pull(card("minutes.md"), tab("Library", "middle"));
  await letGo();
  assert.equal(await tab("minutes.md", "middle").count(), 0, "its own side does nothing");

  await pull(card("minutes.md"), strip());
  await over().filter({ hasText: /^Drop to open$/ }).waitFor();
  await shot("open");
  await letGo();
  await waitFor(async () => (await tab("minutes.md").getAttribute("aria-selected")) === "true", { message: "it is open on the right" });

  // From the right side to the middle, where the Library takes files on its page: its tabs do not.
  await tab("Files").click();
  await pull(row("README.md"), strip("middle"));
  await letGo();
  await waitFor(async () => (await tab("README.md", "middle").getAttribute("aria-selected")) === "true", { message: "it is open in the middle" });

  // Several, onto a page that wants none, and with the right side closed: held at the edge, it opens.
  await tab("Library", "middle").click();
  await tab("minutes.md").click();
  await crew.window.getByRole("button", { name: "Hide the right side" }).click();
  await crew.window.getByRole("button", { name: "Show the right side" }).waitFor();
  await crew.window.waitForTimeout(600);
  await card("totals.csv").click({ modifiers: ["Control"] });
  await card("minutes.md").click({ modifiers: ["Control"] });
  const edge = await crew.window.evaluate(() => ({ x: innerWidth - 12, y: innerHeight / 2 }));
  await pull(card("totals.csv"), edge);
  await crew.window.getByRole("button", { name: "Hide the right side" }).waitFor();
  await crew.window.waitForTimeout(600);
  await move(await middleOf(page()));
  await over().filter({ hasText: /^Drop to open$/ }).waitFor();
  await shot("open-several");
  await letGo();
  await tab("totals.csv").waitFor();
  assert.equal(await tab("minutes.md").count(), 1);
  assert.equal(await crew.window.getByRole("button", { name: "Hide the right side" }).count(), 1, "it stays open");
  await tab("Files").click();
});

test("one of another machine is copied first, and goes by itself when it comes late", async () => {
  const there = path.join(crew.root, "far");
  await mkdir(path.join(there, "folder"), { recursive: true });
  await writeFile(path.join(there, "report.md"), "from afar\n");
  await writeFile(path.join(there, "again.md"), "again\n");
  await writeFile(path.join(there, ".secret"), "x\n");
  remote = await addRemote(crew, "devbox");
  const workspace = await goToMachine(crew, remote, there, "far");
  await standIn();
  await slow(1200);
  await strip().getByRole("tab", { name: "New tab" }).click();
  await page().getByRole("option", { name: "Files" }).click();
  await pull(row("report.md"), page("middle"));
  // It is known before it gets to the edge.
  await crew.window.getByRole("status").filter({ hasText: "Getting it from devbox…" }).waitFor();
  await shot("late");
  await move(PAST);
  assert.deepEqual(await handed(), []);
  await waitFor(async () => (await handed()).length === 1, { message: "it goes once it is here" });
  const [[copy]] = (await handed()) as [[string]];
  assert.equal(path.basename(copy), "report.md");
  assert.equal(await readFile(copy, "utf8"), "from afar\n");
  await letGo();

  // Let go before it is here, nothing is left on the pointer: it is told of.
  await pull(row("again.md"), PAST);
  await letGo();
  await notice("again.md is on this machine now").waitFor();
  assert.equal((await handed()).length, 1);

  await pull(row("folder"), PAST);
  await crew.window.getByRole("status").filter({ hasText: "Folders can’t leave devbox" }).waitFor();
  await shot("refused");
  await crew.window.keyboard.press("Escape");
  await letGo();
  await pull(row(".secret"), PAST);
  await crew.window.getByRole("status").filter({ hasText: "Hidden files can’t leave devbox" }).waitFor();
  await crew.window.keyboard.press("Escape");
  await letGo();
  assert.equal((await handed()).length, 1);

  // A chat there can't read a folder of this computer.
  await remoteRequest(remote, "session_create", { workspaceId: workspace.id, kind: "terminal", name: "Far away", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await sidebar().getByRole("button", { name: "Far away", exact: true }).click();
  await page("middle").getByRole("form", { name: "Message" }).waitFor();
  await fromOutside([path.join(crew.root, "papers/Contracts")], await middleOf(page("middle")));
  await crew.window.getByRole("alert").filter({ hasText: "Folders of this machine can’t be attached to a chat on devbox" }).waitFor();
  await shot("folder");
  assert.equal(await attached().count(), 0);
  // What it was held under may still be on its way out, beside why it could not be taken.
  await waitFor(async () => (await crew.window.locator(".drop-over").count()) === 0, { message: "what was drawn is gone" });
  // A file does go there.
  await fromOutside([path.join(crew.root, "papers/quote.pdf")], await middleOf(page("middle")));
  await attached().filter({ hasText: "quote.pdf" }).waitFor();
});
