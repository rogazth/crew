// A file on another machine is never offered to this Mac's Finder or apps: not
// from its tab, not from the notice for one Crew can't show, not by dragging it
// out of the explorer. The same path opened from this Mac's workspace is.
// The two machines share this disk here, which is what makes the path the same.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import {
  addRemote,
  launchCrew,
  MOD,
  openFolderOn,
  pressChord,
  remoteRequest,
  sessionTab,
  startChat,
  workspaceMark,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";
import type { Session, Workspace } from "../src/lib/types.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP4z8DwnwEIGBgY/jMwAAAjBQP9jGqOQwAAAABJRU5ErkJggg==";

let crew: Crew;
let remote: RemoteDaemon;
let atelier: Workspace;
let chats: { studio: Session; atelier: Session };
/** Outside every workspace: nothing in the path says whose file it is. */
let shot: string;
let data: string;

before(async () => {
  crew = await launchCrew({ repos: [{ name: "studio", files: { "README.md": "# studio\n" } }] });
  remote = await addRemote(crew, "devbox");
  const out = path.join(crew.root, "out");
  await mkdir(out, { recursive: true });
  shot = path.join(out, "shot.png");
  data = path.join(out, "data.bin");
  await writeFile(shot, Buffer.from(PNG, "base64"));
  await writeFile(data, Buffer.from([0xff, 0xfe, 0x00, 0x81, 0x92]));
  const folder = await crew.makeRepo("atelier");
  await writeFile(path.join(folder, "notes.md"), "# notes\n");
  atelier = await openFolderOn(crew, remote, folder);
  const text = `made [the shot](${shot}) and [the data](${data})`;
  const there = await startChat(crew, text, () => remoteRequest<Session[]>(remote, "session_list", { workspaceId: atelier.id }));
  await workspaceMark(crew, "studio").click();
  const studio = crew.workspaces[0]!;
  const here = await startChat(crew, text, () => crew.request<Session[]>("session_list", { workspaceId: studio.id }));
  chats = { studio: here, atelier: there };
});

after(async () => {
  await remote?.stop();
  await crew?.close();
});

const button = (name: string) => crew.window.getByRole("button", { name, exact: true }).filter({ visible: true });
const image = () => crew.window.getByRole("img", { name: shot }).filter({ visible: true });
const notice = () => crew.window.getByText("data.bin isn't a text file.").filter({ visible: true });

/** Opens the file from the reply that links it, in that workspace's chat. */
async function openFrom(workspace: "studio" | "atelier", file: string) {
  await workspaceMark(crew, workspace).click();
  await sessionTab(crew, chats[workspace]).click();
  await crew.window.locator(`[data-message] a[title="${file}"]:visible`).last().click();
}

test("an image on another machine is shown with no button for Finder", async () => {
  await openFrom("studio", shot);
  await image().waitFor();
  assert.equal(await button("Show in Finder").count(), 1, "this Mac's is offered");
  await openFrom("atelier", shot);
  await image().waitFor();
  assert.equal(await button("Show in Finder").count(), 0);
});

test("a file Crew can't show offers this Mac's apps only when it is here", async () => {
  await openFrom("studio", data);
  await notice().waitFor();
  assert.equal(await button("Open in Default App").count(), 1);
  assert.equal(await button("Show in Finder").count(), 1);
  await openFrom("atelier", data);
  await notice().waitFor();
  assert.equal(await button("Open in Default App").count(), 0);
  assert.equal(await button("Show in Finder").count(), 0);
  if (process.env.E2E_SHOTS) await crew.window.screenshot({ path: path.join(process.env.E2E_SHOTS, "file-notice-remote.png") });
});

test("going from one workspace to the other keeps each tab with its machine", async () => {
  // The same file is the tab on screen in both.
  for (const [workspace, offered] of [["studio", 1], ["atelier", 0], ["studio", 1], ["atelier", 0]] as const) {
    await workspaceMark(crew, workspace).click();
    await crew.window.locator(`[data-sidebar-panel] button[data-session="${chats[workspace].id}"]`).first().waitFor();
    await notice().waitFor();
    assert.equal(await button("Show in Finder").count(), offered, workspace);
  }
});

test("the explorer drags a file out of the window only when it is on this Mac", async () => {
  const row = (name: string) => crew.window.getByRole("complementary", { name: "Explorer" }).getByRole("treeitem", { name, exact: true });
  await workspaceMark(crew, "studio").click();
  await sessionTab(crew, chats.studio).click();
  await pressChord(crew, `${MOD}+Shift+e`);
  await row("README.md").waitFor();
  assert.equal(await row("README.md").getAttribute("draggable"), "true");
  await workspaceMark(crew, "atelier").click();
  await sessionTab(crew, chats.atelier).click();
  await pressChord(crew, `${MOD}+Shift+e`);
  await row("notes.md").waitFor({ timeout: 10_000 });
  assert.equal(await row("notes.md").getAttribute("draggable"), "false");
});
