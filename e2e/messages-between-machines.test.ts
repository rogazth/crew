// An agent here writes to one on another machine, "studio", in the same workspace. Its row says which machine and opens
// that session, the message arrives with who wrote it, and the answer comes back to the chat that asked. With studio
// off the message waits on this Mac, its row says so, and it arrives once when studio is back. One that can't be
// delivered says it in the same row.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { CentralStatus, ThreadPage } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, composerOf, launchCrew, machineIs, nodeOf, remoteRequest, sendInChat, sessionRow, turnOver, waitFor, workspaceMark, type Crew, type RemoteDaemon } from "./harness.ts";

/** `E2E_SHOTS=<dir>` leaves pictures there, light and dark, with longer names. */
const SHOTS = process.env.E2E_SHOTS;
const STUDIO = SHOTS ? "Mac mini" : "studio";

let crew: Crew;
let studio: RemoteDaemon;
let here: Session;
let there: Session;

async function shot(name: string): Promise<void> {
  if (!SHOTS) return;
  await crew.window.mouse.move(5, 5);
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(350);
    await crew.window.screenshot({ path: path.join(SHOTS, `${name}-${colorScheme}.png`) });
  }
}

const made = (workspace: Workspace, name: string) => ({
  workspaceId: workspace.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null,
});

/** The agent of the chat on screen sends `text` to `to`, over Crew's own tools. */
async function writes(to: Session, text: string): Promise<void> {
  fs.writeFileSync(path.join(crew.home, "fake-claude-send.json"), JSON.stringify([{ to: to.id, text }]));
  await sendInChat(crew, "sendfiles");
  await turnOver(crew);
}

async function open(session: Session): Promise<void> {
  await sessionRow(crew, session).click({ force: true });
  await composerOf(crew, session).waitFor();
}

const lines = () => crew.window.locator("[data-letter]:visible");
const between = (): Promise<ThreadPage> => crew.request<ThreadPage>("thread_messages", { a: here.id, b: there.id, sessionId: here.id, limit: 40 });
/** How many times `text` landed on studio. */
async function landed(text: string): Promise<number> {
  const page = await remoteRequest<ThreadPage>(studio, "thread_messages", { a: here.id, b: there.id, sessionId: there.id, limit: 40 });
  return page.letters.filter((letter) => letter.text === text && letter.to.id === there.id).length;
}

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
  studio = await addRemote(crew, STUDIO, { direct: true });
  await waitFor(async () => (await remoteRequest<CentralStatus>(studio, "central_status")).central !== null, { message: "studio follows this Mac's list", timeout: 20_000 });
  const shared = await crew.request<Workspace>("central_workspace_create", { name: "Launch", repos: [], machines: [await nodeOf(crew), await nodeOf(crew, studio)] });
  await waitFor(async () => (await remoteRequest<Workspace[]>(studio, "workspace_list")).some((row) => row.id === shared.id && row.path), { message: "studio has it", timeout: 20_000 });
  await waitFor(async () => (await crew.request<Workspace[]>("workspace_list")).some((row) => row.id === shared.id && row.path), { message: "and this Mac" });
  here = await crew.request<Session>("session_create", made(shared, "Campaign plan"));
  there = await remoteRequest<Session>(studio, "session_create", made(shared, "Press release"));
  await workspaceMark(crew, "Launch").click();
  await sessionRow(crew, there).waitFor();
});

after(async () => {
  await crew?.close();
  await studio?.stop();
});

test("a message to an agent on another machine says where it is, and the answer comes back", async () => {
  await open(here);
  await writes(there, "Is the press release ready?");
  const sent = lines().first();
  await sent.getByText(`on ${STUDIO}`).waitFor();
  await waitFor(async () => (await landed("Is the press release ready?")) === 1, { message: "it is on studio" });

  // The name opens the session it went to, on its own machine.
  await sent.getByText("Press release").click();
  await composerOf(crew, there).waitFor();
  await lines().first().getByText("Message from").waitFor();
  await lines().first().getByText("Campaign plan").waitFor();
  await writes(here, "Yes, it is in the shared folder.");

  await open(here);
  await waitFor(async () => (await between()).letters.some((letter) => letter.from.id === there.id && letter.from.machine === STUDIO), { message: "the answer is here" });
  const answer = lines().last();
  await answer.getByText("Press release").waitFor();
  await answer.getByText(`on ${STUDIO}`).waitFor();
  await shot("messages-01-answered");
});

test("with the other machine off the message waits, its row says so, and it arrives once", async () => {
  await turnOver(crew);
  await studio.stop();
  await machineIs(crew, STUDIO, "off");
  await writes(there, "Please add the new date.");
  const row = lines().last();
  await row.getByText(`waiting for ${STUDIO}, which is off`).waitFor();
  await shot("messages-02-waiting");

  await studio.start();
  await machineIs(crew, STUDIO, "on");
  await row.getByText(`on ${STUDIO}`, { exact: true }).waitFor({ timeout: 30_000 });
  assert.equal(await landed("Please add the new date."), 1);
  await shot("messages-03-arrived");
});

test("a message that can't be delivered says it in its row", async () => {
  await turnOver(crew);
  await studio.stop();
  await machineIs(crew, STUDIO, "off");
  await writes(there, "One last thing.");
  const id = await waitFor(async () => (await between()).letters.find((letter) => letter.text === "One last thing.")?.id, { message: "it waits" });
  const row = crew.window.locator(`[data-letter="${id}"]:visible`);
  await row.getByText(`waiting for ${STUDIO}, which is off`).waitFor();

  await studio.start();
  await remoteRequest(studio, "session_delete", { id: there.id });
  await machineIs(crew, STUDIO, "on");
  await waitFor(async () => (await between()).letters.find((letter) => letter.id === id)?.state !== "pending", { message: "it ended", timeout: 30_000 });
  const ended = (await between()).letters.find((letter) => letter.id === id);
  // studio may take it before its session is deleted: either way the row says what happened, and nothing waits.
  await row.getByText(ended?.state === "disposed" ? "not delivered" : `on ${STUDIO}`, { exact: true }).waitFor();
  await shot("messages-04-ended");
});
