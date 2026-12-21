// The card of a session on another machine: its images come from that machine,
// even when it arrives while the window shows one of this Mac's workspaces.
// The two machines share this disk here, so what the window asks each daemon
// is the witness: an image read from this Mac's disk would load too.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { WorkspaceIcon } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import {
  addRemote,
  composerOf,
  launchCrew,
  openFolderOn,
  remoteRequest,
  sendInChat,
  sessionRow,
  waitFor,
  workspaceMark,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";

const CREW = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/crew");
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#4f46e5"/><circle cx="32" cy="32" r="14" fill="#fff"/></svg>\n`;
const MARK_URL = `data:image/svg+xml;base64,${Buffer.from(MARK).toString("base64")}`;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP4z8DwnwEIGBgY/jMwAAAjBQP9jGqOQwAAAABJRU5ErkJggg==";

let crew: Crew;
let remote: RemoteDaemon;
let atelier: Workspace;
let session: Session;
let shot: string;

before(async () => {
  crew = await launchCrew({ repos: [{ name: "studio", files: { "README.md": "# studio\n" } }] });
  remote = await addRemote(crew, "devbox");
  const folder = await crew.makeRepo("atelier");
  await mkdir(path.join(folder, "brand"), { recursive: true });
  await writeFile(path.join(folder, "brand/mark.svg"), MARK);
  shot = path.join(crew.root, "shots", "shot.png");
  await mkdir(path.dirname(shot), { recursive: true });
  await writeFile(shot, Buffer.from(PNG, "base64"));
  atelier = await openFolderOn(crew, remote, folder);
  // Without full autonomy, so it asks with a card.
  session = await remoteRequest<Session>(remote, "session_create", {
    workspaceId: atelier.id,
    kind: "terminal",
    name: "New session",
    provider: "claude",
    model: "",
    description: "",
    autonomy: "auto",
    worktree: null,
  });
  await openChat();
});

after(async () => {
  await remote?.stop();
  await crew?.close();
});

async function openChat() {
  const row = sessionRow(crew, session).first();
  await row.waitFor({ timeout: 15_000 });
  await row.click({ force: true });
  await composerOf(crew, session).waitFor();
}

const pending = () => crew.window.locator('[data-confirm="pending"]:visible');
const button = (name: string) => pending().getByRole("button", { name, exact: true });
const proposed = () =>
  pending()
    .getByRole("img", { name: "Proposed icon" })
    .locator("img")
    .getAttribute("src", { timeout: 1000 })
    .catch(() => null);
const railImage = (name: string) =>
  workspaceMark(crew, name)
    .locator("img")
    .first()
    .getAttribute("src", { timeout: 1000 })
    .catch(() => null);

/** The copies that machine keeps of images waiting for an answer. */
const proposedDir = () => path.join(remote.dataDir, "workspace-icons", "proposed");
const copies = async () => (existsSync(proposedDir()) ? readdir(proposedDir()) : []);

/** From now on, the window keeps which daemon it asks for each file. */
async function watchReads() {
  await crew.window.evaluate(() => {
    const reads: { url: string; method: string; path: string }[] = [];
    (window as unknown as { fileReads: typeof reads }).fileReads = reads;
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string" && /"(read_file_base64|path_is_file)"/.test(data)) {
        const { method, params } = JSON.parse(data) as { method: string; params: { path: string } };
        reads.push({ url: this.url, method, path: params.path });
      }
      send.call(this, data);
    };
  });
}

const reads = () => crew.window.evaluate(() => (window as unknown as { fileReads: { url: string; method: string; path: string }[] }).fileReads);

/** The window in light and dark, when E2E_SHOTS names a folder. */
async function shots(name: string) {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  for (const scheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme: scheme });
    // The colours fade from one to the other.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await crew.window.screenshot({ path: path.join(dir, `${name}-${scheme}.png`) });
  }
  await crew.window.emulateMedia({ colorScheme: null });
}

test("a card and an image that arrive while this Mac's workspace is on screen are read from the session's machine", async () => {
  await watchReads();
  // The reply repeats what was sent, so the shell's comment is an image in it.
  await sendInChat(crew, `!sleep 3 && ${CREW} workspace set-icon repo --path brand/mark.svg # ![shot](${shot})`);
  await workspaceMark(crew, "studio").click();
  await waitFor(async () => (await sessionRow(crew, session).count()) === 0, { message: "this Mac's workspace is on screen" });
  const status = async () => (await remoteRequest<Session | null>(remote, "session_get", { id: session.id }))?.status;
  await waitFor(async () => (await copies()).length === 1 && (await status()) !== "working", { message: "the agent asks meanwhile", timeout: 20_000 });
  assert.equal(await pending().count(), 0, "it asked with its chat out of sight");

  await workspaceMark(crew, "atelier").click();
  await pending().waitFor({ timeout: 15_000 });
  await waitFor(async () => (await proposed()) === MARK_URL, { message: "the card shows the icon proposed" });
  assert.ok(await button("Change").isEnabled());
  const image = crew.window.locator(`[data-message]:visible img[src="data:image/png;base64,${PNG}"]`).first();
  await image.waitFor({ timeout: 10_000 });

  const asked = await reads();
  const files = asked.filter((one) => one.method === "read_file_base64").map((one) => one.path);
  assert.ok(files.some((file) => file.startsWith(path.join(remote.dataDir, "workspace-icons"))), JSON.stringify(asked));
  assert.ok(files.includes(shot), JSON.stringify(asked));
  assert.deepEqual(
    asked.filter((one) => Number(new URL(one.url).port) !== remote.dialPort),
    [],
    "this Mac is asked for none of them",
  );
  await shots("remote-1-card");
});

test("an icon that cannot be read cannot be approved, and it comes back with its machine", async () => {
  const dir = proposedDir();
  const [copy] = await copies();
  assert.ok(copy);
  const aside = path.join(remote.dataDir, copy);
  await rename(path.join(dir, copy), aside);
  await crew.reload();
  await pending().waitFor({ timeout: 15_000 });
  await waitFor(async () => (await button("Change").isDisabled()) && (await button("Keep as is").isEnabled()), { message: "only keeping it is offered" });
  await shots("remote-2-unread");

  await remote.stop();
  await rename(aside, path.join(dir, copy));
  await remote.start();
  await waitFor(async () => (await proposed()) === MARK_URL, { message: "the icon is read once the machine answers", timeout: 30_000 });
  await waitFor(() => button("Change").isEnabled(), { message: "it can be approved again" });
});

test("approving it changes the workspace on that machine, and only that one", async () => {
  await button("Change").click();
  await waitFor(async () => (await railImage("atelier")) === MARK_URL, { message: "the rail wears it" });
  assert.equal(await railImage("studio"), null);
  assert.equal((await remoteRequest<WorkspaceIcon>(remote, "workspace_icon_get", { id: atelier.id })).choice, "repo");
  assert.equal(await crew.window.locator('[data-confirm="applied"]:visible').last().textContent(), "Workspace icon changed");
  await shots("remote-3-applied");
});
