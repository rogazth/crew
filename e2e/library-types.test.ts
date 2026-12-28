// Library opens every kind of file the app shows, with the real files the window acts a library out with (src/state/samples), sent here by a
// bot; and says of the one it can't show what there is to do with it.
import assert from "node:assert/strict";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { agentAtWork } from "./agents.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

const SAMPLES = fileURLToPath(new URL("../src/state/samples", import.meta.url));

let crew: Crew;

const page = (name: string) => crew.window.getByRole("region", { name, exact: true });
const library = () => page("Library");
const press = (keys: string) => crew.window.keyboard.press(keys);
const toLibrary = () => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Library", exact: true }).click();

/** Opens one from Library, looks at it on its page, and comes back. */
async function looks(name: string, at: (file: ReturnType<typeof page>) => Promise<void>) {
  await library().getByRole("button", { name: `Open ${name}`, exact: true }).click();
  const file = page(name);
  try {
    await at(file);
  } finally {
    await file.getByRole("button", { name: "Back to Library", exact: true }).click();
    await library().waitFor();
  }
}

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
  const ada = await agentAtWork(crew, { name: "Ada", shown: false });
  const folder = path.join(crew.root, "papers");
  await mkdir(folder);
  const names = await readdir(SAMPLES);
  for (const name of names) await copyFile(path.join(SAMPLES, name), path.join(folder, name));
  await writeFile(path.join(folder, "Notes.md"), "# Notes\n\nBring the good scissors.\n");
  const files = [...names, "Notes.md"].map((name) => path.join(folder, name));
  const sent = await ada.tool("send_message", { to: "user", text: "Here they are", files });
  assert.ok(sent.ok, sent.text);
  await toLibrary();
});

after(async () => crew?.close());

test("a PDF is drawn, page after page", async () => {
  await looks("Contract.pdf", async (file) => {
    const paper = file.getByRole("document", { name: "Contract.pdf" });
    await paper.getByText("Kitchen renovation contract").first().waitFor();
    await paper.locator("canvas").first().waitFor();
  });
});

test("a presentation shows all its slides", async () => {
  await looks("Fair stalls.pptx", async (file) => {
    await file.getByRole("group", { name: "Slide 5", exact: true }).waitFor();
    await file.getByText("Street fair stalls").waitFor();
  });
});

test("a Word document has its headings, list and table", async () => {
  await looks("Lisbon itinerary.docx", async (file) => {
    const paper = file.getByRole("document", { name: "Lisbon itinerary.docx" });
    for (const words of ["Day by day", "Buy the airport train tickets", "Sun 5:20 pm"]) await paper.getByText(words).waitFor();
  });
});

test("a workbook shows its two sheets, with what its formulas come to", async () => {
  await looks("Fair takings.xlsx", async (file) => {
    await file.getByRole("tab", { name: "Sales" }).waitFor();
    await file.getByRole("tab", { name: "Costs" }).click();
    await file.getByRole("group", { name: "Costs" }).click({ position: { x: 90, y: 50 } });
    await press(`${MOD}+Home`);
    await press("ArrowDown");
    await waitFor(async () => (await file.getByRole("textbox", { name: "Cell A2", exact: true }).inputValue()) === "Stall fee, two days");
  });
});

test("a sound and a film play", async () => {
  await looks("Opening hours.mp3", async (file) => {
    const sound = file.locator("audio");
    await waitFor(() => sound.evaluate((audio: HTMLAudioElement) => audio.duration > 20), { message: "how long it is" });
  });
  await looks("Kitchen plan.webm", async (file) => {
    const film = file.locator("video");
    await waitFor(() => film.evaluate((video: HTMLVideoElement) => video.videoWidth > 0 && video.duration > 7), { message: "it has a picture" });
  });
});

test("one that can't be shown says so, and can be had", async () => {
  await looks("Receipts.zip", async (file) => {
    await file.getByText("This file can’t be shown here").waitFor();
    await file.getByRole("button", { name: "Download", exact: true }).click();
    const downloads = await crew.app.evaluate(({ app }) => app.getPath("downloads"));
    const there = await readFile(path.join(SAMPLES, "Receipts.zip"));
    await waitFor(async () => (await readFile(path.join(downloads, "Receipts.zip")).catch(() => Buffer.alloc(0))).equals(there), { message: "it is in Downloads" });
  });
});

test("a photo opens in the viewer", async () => {
  await library().getByRole("button", { name: "Open Tram 28.jpg", exact: true }).click();
  const viewer = crew.window.getByRole("dialog", { name: "Tram 28.jpg", exact: true });
  await waitFor(() => viewer.getByRole("img").first().evaluate((img: HTMLImageElement) => img.naturalWidth === 1280), { message: "the whole photo" });
  await press("Escape");
  await viewer.waitFor({ state: "detached" });
});

test("what is written opens in a tab of its own", async () => {
  await library().getByRole("button", { name: "Open Notes.md", exact: true }).click();
  await crew.window.getByText("Bring the good scissors.").waitFor();
});
