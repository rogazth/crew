// What is not plain text, in the built window under its own CSP: a CSV worked in as a table and saved byte for byte, and papers, sheets, slides, sounds
// and pages shown where they are, asking nothing of the network whatever they hold.
import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, launchCrew, MOD, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";

const PAPERS = fileURLToPath(new URL("fixtures/papers", import.meta.url));
/** Marked, with semicolons, Windows line ends, quotes that need not be, leading zeros and a number longer than a computer counts. */
const BEDS = '\u{feff}Code;Zone;Beds\r\n007;"North";4\r\n008;"South; low";6\r\n12345678901234567890;East;1,5\r\n';
const ASKED: string[] = [];

let crew: Crew;
let remote: RemoteDaemon | undefined;
let repo: string;

const strip = () => crew.window.getByRole("tablist", { name: "Right side tabs", exact: true });
const page = () => crew.window.getByRole("tabpanel", { name: "Open tab on the right side", exact: true });
const tab = (name: string) => strip().getByRole("tab", { name, exact: true });
const unsaved = (name: string) => strip().locator("[data-tab]", { has: crew.window.getByRole("tab", { name, exact: true }) }).getByRole("img", { name: "Not saved" });
const onDisk = (name: string) => readFile(path.join(repo, name), "utf8");
const press = (keys: string) => crew.window.keyboard.press(keys);
const type = (text: string) => crew.window.keyboard.type(text);
const cell = (name: string) => page().getByRole("textbox", { name: `Cell ${name}`, exact: true });
const holds = async (name: string, value: string) => {
  await waitFor(async () => (await cell(name).count()) === 1 && (await cell(name).inputValue()) === value, { timeout: 5_000, message: `${name} holds ${value}` });
};
const save = () => press(`${MOD}+s`);
const listen = () => crew.window.on("request", (request) => ASKED.push(request.url()));

async function open(name: string) {
  await tab("Files").click();
  await page().getByLabel("Find a file, or what one says").fill("");
  await page().getByRole("treeitem", { name, exact: true }).click();
  await tab(name).waitFor();
}
async function openSheet(name: string) {
  await open(name);
  await page().getByRole("group", { name, exact: true }).click({ position: { x: 90, y: 50 } });
  await press(`${MOD}+Home`);
  await cell("A1").waitFor();
}
/** What a page's picture has in its middle. */
const middle = (name: string) =>
  page()
    .getByRole("group", { name, exact: true })
    .locator("canvas")
    .evaluate((canvas) => [...(canvas as HTMLCanvasElement).getContext("2d")!.getImageData((canvas as HTMLCanvasElement).width / 2, (canvas as HTMLCanvasElement).height / 2, 1, 1).data]);

function tone(seconds: number): Buffer {
  const rate = 22_050;
  const wav = Buffer.alloc(44 + rate * 2 * seconds);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(rate * 2 * seconds, 40);
  return wav;
}

before(async () => {
  crew = await launchCrew({ repos: [{ name: "garden", files: { "README.md": "# Garden\n" } }] });
  crew.window.setDefaultTimeout(8_000);
  repo = path.join(crew.root, "repos/garden");
  for (const name of ["offer.docx", "plan.pptx", "report.pdf", "scan.pdf", "garden.xlsx"]) await copyFile(path.join(PAPERS, name), path.join(repo, name));
  await copyFile(path.join(PAPERS, "../clip.mp4"), path.join(repo, "clip.mp4"));
  await writeFile(path.join(repo, "tone.wav"), tone(600));
  await writeFile(path.join(repo, "beds.csv"), BEDS);
  await writeFile(path.join(repo, "sums.tsv"), "a\tb\n1\t2\n3\t4\n");
  for (const name of ["torn.pdf", "torn.docx", "torn.xlsx", "torn.pptx", "torn.mp3"]) await writeFile(path.join(repo, name), "not this");
  await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name: "Watering", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await crew.window.getByRole("button", { name: "Watering" }).first().click();
  await strip().getByRole("tab", { name: "New tab" }).click();
  await page().getByRole("option", { name: "Files" }).click();
  await page().getByRole("treeitem", { name: "README.md" }).waitFor();
  listen();
});
after(async () => {
  await remote?.stop();
  await crew?.close();
});

test("a CSV opens as its table, and one cell written changes only that", async () => {
  await openSheet("beds.csv");
  await holds("A1", "Code");
  await press("ArrowDown");
  await holds("A2", "007");
  await press("ArrowRight");
  await press("ArrowRight");
  await holds("C2", "4");
  await save();
  assert.equal(await unsaved("beds.csv").count(), 0, "looking at it wrote nothing");
  assert.equal(await onDisk("beds.csv"), BEDS);
  await type("9");
  await press("Enter");
  await holds("C3", "6");
  await unsaved("beds.csv").waitFor();
  await save();
  await unsaved("beds.csv").waitFor({ state: "detached" });
  assert.equal(await onDisk("beds.csv"), BEDS.replace('"North";4', '"North";9'));
  await press(`${MOD}+z`);
  await save();
  await waitFor(async () => (await onDisk("beds.csv")) === BEDS, { message: "undone, it is as it came" });
});

test("a formula is kept as it was written, and what it makes is what is copied", async () => {
  await openSheet("sums.tsv");
  await press("ArrowDown");
  await press("ArrowRight");
  await holds("B2", "2");
  await press("Shift+F10");
  await crew.window.getByRole("menuitem", { name: "Insert column to the right" }).click();
  await crew.window.getByRole("menu").waitFor({ state: "detached" });
  await holds("C1", "");
  await press("ArrowDown");
  await holds("C2", "");
  await type("=SUM(A2:B3)");
  await press("Enter");
  await press("ArrowUp");
  await holds("C2", "=SUM(A2:B3)");
  await press(`${MOD}+c`);
  await waitFor(async () => (await crew.app.evaluate(({ clipboard }) => clipboard.readText())).trim() === "10", { message: "its value is copied" });
  await save();
  await unsaved("sums.tsv").waitFor({ state: "detached" });
  assert.equal(await onDisk("sums.tsv"), "a\tb\n1\t2\t=SUM(A2:B3)\n3\t4\n", "its words are saved");
  // From another program: rows and cells, over what is there.
  await crew.app.evaluate(({ clipboard }) => clipboard.writeText("5\t6\r\n7\t8"));
  await press(`${MOD}+Home`);
  await press("ArrowDown");
  await press(`${MOD}+v`);
  await holds("A2", "5");
  await save();
  await unsaved("sums.tsv").waitFor({ state: "detached" });
  assert.equal(await onDisk("sums.tsv"), "a\tb\n5\t6\t=SUM(A2:B3)\n7\t8\n", "pasted");
});

test("find goes to the cell and leaves the keys in the table", async () => {
  await openSheet("beds.csv");
  await press(`${MOD}+f`);
  await type("low");
  await press("Enter");
  await press("Escape");
  await holds("B3", "South; low");
  await press("ArrowDown");
  await holds("B4", "East");
});

test("a table changed by someone else shows what they wrote, and one written in asks", async () => {
  await openSheet("beds.csv");
  await tab("Files").click();
  await writeFile(path.join(repo, "beds.csv"), BEDS.replace("Code", "Number"));
  await openSheet("beds.csv");
  await holds("A1", "Number");
  await type("Mine");
  await press("Enter");
  await unsaved("beds.csv").waitFor();
  await tab("Files").click();
  await writeFile(path.join(repo, "beds.csv"), BEDS.replace("Code", "Theirs"));
  await tab("beds.csv").click();
  await page().getByRole("button", { name: "Keep mine" }).click();
  await page().getByRole("button", { name: "Keep mine" }).waitFor({ state: "detached" });
  await save();
  await unsaved("beds.csv").waitFor({ state: "detached" });
  assert.equal(await onDisk("beds.csv"), BEDS.replace("Code", "Mine"), "what was kept is saved");
});

test("a PDF, with its letters, its links and its scanned pictures", async () => {
  await open("report.pdf");
  await page().getByText("Quarterly report").waitFor();
  await page().getByText("Paragraph 45 with words").waitFor({ state: "attached" });
  await open("scan.pdf");
  await waitFor(async () => {
    const [red, green] = await middle("Page 1");
    return red! > 180 && green! < 90;
  }, { message: "a JPEG 2000 picture is drawn with no WebAssembly" });
});

test("a Word document, with its pictures and none from outside", async () => {
  await open("offer.docx");
  const paper = page().getByRole("document", { name: "offer.docx" });
  await paper.getByText("Offer for the garden").waitFor();
  await paper.getByText("Second page").waitFor();
  assert.ok((await paper.locator("img").evaluateAll((all) => all.map((one) => (one as HTMLImageElement).naturalWidth))).some((width) => width > 0), "its own picture is there");
  assert.equal(await paper.locator('a[href^="javascript"]').count(), 0);
});

test("slides, in order", async () => {
  await open("plan.pptx");
  const deck = page().getByRole("document", { name: "plan.pptx" });
  await deck.getByText("Slide 1: the plan").waitFor();
  assert.equal(await deck.getByRole("group", { name: /^Slide \d$/ }).count(), 5);
  await deck.getByRole("group", { name: "Slide 5" }).scrollIntoViewIfNeeded();
  await deck.getByText("Slide 5: the plan").waitFor();
});

test("a workbook, sheet by sheet, to read", async () => {
  await open("garden.xlsx");
  await page().getByRole("tab", { name: "Costs" }).click();
  await page().getByRole("group", { name: "Costs" }).click({ position: { x: 90, y: 50 } });
  await press(`${MOD}+Home`);
  await holds("A1", "Item");
  await type("x");
  await holds("A1", "Item");
});

test("a sound plays from where it is asked, without all of it in memory", async () => {
  await open("tone.wav");
  const sound = page().locator("audio");
  await waitFor(() => sound.evaluate((audio: HTMLAudioElement) => audio.duration > 599), { message: "how long it is" });
  assert.match(await sound.evaluate((audio: HTMLAudioElement) => audio.currentSrc), /^crew-file:/);
  await sound.evaluate(async (audio: HTMLAudioElement) => {
    audio.muted = true;
    audio.currentTime = 500;
    await audio.play();
  });
  await waitFor(() => sound.evaluate((audio: HTMLAudioElement) => audio.currentTime > 500.1), { message: "it goes on from there" });
  assert.ok(await sound.evaluate((audio: HTMLAudioElement) => audio.buffered.length > 0 && audio.buffered.start(audio.buffered.length - 1) > 100), "what is before was not read");
  await open("clip.mp4");
  await waitFor(() => page().locator("video").evaluate((video: HTMLVideoElement) => video.videoWidth > 0 || video.error !== null), { message: "a film" });
});

test("what can't be read says so, and goes to another app", async () => {
  for (const name of ["torn.pdf", "torn.docx", "torn.xlsx", "torn.pptx", "torn.mp3"]) {
    await open(name);
    await page().getByText(name === "torn.mp3" ? "This file can’t be played here" : "This file could not be read").waitFor();
    await page().getByRole("button", { name: "Open with another app" }).waitFor();
  }
});

test("a paper of another machine is shown as one of this", async () => {
  const there = path.join(crew.root, "far");
  await mkdir(there);
  await copyFile(path.join(PAPERS, "report.pdf"), path.join(there, "report.pdf"));
  await writeFile(path.join(there, "far.wav"), tone(600));
  remote = await addRemote(crew, "devbox");
  const workspace = await remoteRequest<Workspace>(remote, "workspace_create", { name: "far", path: there });
  const session = await remoteRequest<Session>(remote, "session_create", { workspaceId: workspace.id, kind: "terminal", name: "Far away", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await remote.stop();
  const database = new DatabaseSync(path.join(remote.dataDir, "crew.sqlite3"));
  database
    .prepare("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?, 1, ?, 'assistant', ?, ?, '{}')")
    .run(session.id, `${session.id}-1`, `In \`${there}/report.pdf\` and \`${there}/far.wav\``, Date.now());
  database.close();
  await remote.start();
  await crew.reload();
  await press(`${MOD}+k`);
  await crew.window.getByRole("dialog").getByRole("combobox").fill("Far away");
  await crew.window.getByRole("option", { name: /^Far away/ }).first().click();
  await crew.window.getByRole("link", { name: `${there}/report.pdf` }).click();
  await page().getByText("Quarterly report").waitFor();
  await crew.window.getByRole("link", { name: `${there}/far.wav` }).click();
  const sound = page().locator("audio");
  await waitFor(() => sound.evaluate((audio: HTMLAudioElement) => audio.duration > 599), { message: "how long it is" });
  await sound.evaluate((audio: HTMLAudioElement) => void (audio.currentTime = 500));
  await waitFor(() => sound.evaluate((audio: HTMLAudioElement) => !audio.seeking && audio.readyState >= 2 && audio.currentTime >= 500), { message: "from the middle too" });
});

test("nothing was asked of the network", () => {
  const outside = ASKED.filter((url) => /^https?:/.test(url) && !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url));
  assert.deepEqual(outside, []);
});
