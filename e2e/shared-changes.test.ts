// What two machines share, changed from either. The same project was a workspace on this Mac and another on "studio"
// before they shared one list: Crew says so, and they are joined with the person's choices, the account only one of
// them used among them, and nothing of either lost. An agent on studio then asks to add a rule: the card is answered
// here and the rule is on both. One with full access changes the description at once, and the settings undo it.
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CentralJoinPair, CentralStatus, Connector, WorkspaceChange, WorkspaceProfile } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import {
  addRemote,
  approvingSignIns,
  composerOf,
  launchCrew,
  openConnectorSettings,
  remoteRequest,
  sendInChat,
  sessionRow,
  turnOver,
  waitFor,
  workspaceMark,
  workspaceRail,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CREW = path.join(ROOT, "target/debug/crew");
const FAKE = path.join(ROOT, "target/debug/examples/fake_connector");

/** `E2E_SHOTS=<dir>` leaves pictures there, light and dark, with longer names and lists. */
const SHOTS = process.env.E2E_SHOTS;
const STUDIO = SHOTS ? "studio-in-the-back-office-second-floor" : "studio";
const NAME = SHOTS ? "Spring launch campaign for the northern region" : "Launch";
const OTHER = SHOTS ? "Spring launch campaign for the northern region" : "Launch site";
const JOINED = SHOTS ? "Spring launch campaign, north" : "Launch plan";
const ADDRESS = "https://github.com/acme/launch.git";
const RULE = SHOTS
  ? "Before sending anything to the press or to a partner, show me the final text with every link opened and checked, and wait for my yes even when the date is close"
  : "Show me every text before it goes out";

const ICON = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#ea580c"/><circle cx="32" cy="32" r="14" fill="#fff"/></svg>',
).toString("base64");

let crew: Crew;
let studio: RemoteDaemon;
let fake: ChildProcess;
/** The older one, made here, and the newer one, made on studio. */
let mine: Workspace;
let theirs: Workspace;
let mySession: Session;
let theirSession: Session;

async function shot(name: string): Promise<void> {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(350);
    await crew.window.screenshot({ path: path.join(SHOTS, `${name}-${colorScheme}.png`) });
  }
}

const listHere = () => crew.request<Workspace[]>("workspace_list");
const listThere = () => remoteRequest<Workspace[]>(studio, "workspace_list");
const profileHere = () => crew.request<WorkspaceProfile>("workspace_profile_get", { id: mine.id });
const profileThere = () => remoteRequest<WorkspaceProfile>(studio, "workspace_profile_get", { id: mine.id });
const rulesOf = (profile: WorkspaceProfile) => profile.rules.map((rule) => rule.body);
const changes = () => crew.request<WorkspaceChange[]>("central_registry_log", { workspaceId: mine.id });
const session = (workspaceId: string, name: string, autonomy: "full" | "auto") => ({
  workspaceId,
  kind: "terminal",
  name,
  provider: "claude",
  model: "",
  description: "",
  autonomy,
  worktree: null,
});

/** The same project cloned under another folder's name. */
async function clone(name: string): Promise<string> {
  const dir = await crew.makeRepo(name);
  execFileSync("git", ["remote", "add", "origin", ADDRESS], { cwd: dir });
  return dir;
}

async function openSettings() {
  await crew.window
    .getByRole("navigation", { name: "Workspace", exact: true })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const dialog = crew.window.getByRole("dialog", { name: "Workspace settings" });
  await dialog.waitFor();
  return dialog;
}

/** The agent of the session on screen runs `crew workspace <args>` in its turn. */
async function agentRuns(args: string): Promise<void> {
  await sendInChat(crew, `!${CREW} workspace ${args}`);
  await turnOver(crew);
}

/** An account used in this Mac's workspace alone. */
async function connectAccount(): Promise<void> {
  const page = crew.window;
  const url = await new Promise<string>((resolve, reject) => {
    fake.once("error", reject);
    createInterface({ input: fake.stdout! }).once("line", resolve);
  });
  await crew.request("connector_add", { registryName: null, builtin: null, url, name: "Fake" });
  await openConnectorSettings(crew);
  await page.getByRole("button", { name: /^Fake/ }).click();
  await page.getByRole("button", { name: "Add an account" }).click();
  const add = page.getByRole("dialog", { name: "Add an account to Fake" });
  await approvingSignIns(crew, async () => {
    await add.getByRole("button", { name: "Sign in" }).click();
    await waitFor(async () => (await account())?.state === "connected", { message: "the sign-in lands" });
  });
  await crew.request("account_workspaces_set", { accountId: (await account())!.id, workspaces: [mine.id] });
}
const account = async () => (await crew.request<Connector[]>("connectors_list", {})).find((one) => one.name === "Fake")?.accounts[0];

before(async () => {
  assert.ok(existsSync(FAKE), "cargo build -p crewd --example fake_connector");
  fake = spawn(FAKE, [], { stdio: ["ignore", "pipe", "inherit"] });
  process.env.CREW_CONNECTORS_INSECURE = "1";
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
  mine = await crew.request<Workspace>("workspace_create", { name: NAME, path: await clone("launch") });
  await crew.request("workspace_profile_save", {
    id: mine.id,
    description: "The site and the emails of the spring launch.",
    add: ["Write in plain English", "Ask before publishing"],
    edit: [],
    remove: [],
  });
  mySession = await crew.request<Session>("session_create", session(mine.id, "Plan the week", "full"));
  await connectAccount();
  const dir = await clone("launch-studio");
  studio = await addRemote(crew, STUDIO, {
    direct: true,
    before: async (remote) => {
      theirs = await remoteRequest<Workspace>(remote, "workspace_create", { name: OTHER, path: dir });
      await remoteRequest(remote, "workspace_profile_save", {
        id: theirs.id,
        description: "Everything about the launch.",
        add: ["Write in plain English", "Keep a copy of every image"],
        edit: [],
        remove: [],
      });
      await remoteRequest(remote, "workspace_icon_set", { id: theirs.id, choice: "upload", upload: { mime: "image/svg+xml", data: ICON } });
      theirSession = await remoteRequest<Session>(remote, "session_create", session(theirs.id, "Cut the video", "auto"));
    },
  });
  await waitFor(async () => (await remoteRequest<CentralStatus>(studio, "central_status")).central !== null, {
    message: "studio follows this Mac's list",
    timeout: 20_000,
  });
  await waitFor(async () => (await crew.request<CentralJoinPair[]>("central_join_suggestions", {})).length === 1, {
    message: "the two are seen to be the same",
    timeout: 20_000,
  });
});

after(async () => {
  await studio?.stop();
  await crew?.close();
  fake?.kill();
});

test("two workspaces of the same project are joined with the person's choices, and nothing of either is lost", async () => {
  const { window } = crew;
  // Settings › Machines says it.
  await openConnectorSettings(crew);
  await window.getByRole("button", { name: "Machines", exact: true }).click();
  const suggestion = window.locator("[data-join-suggestions]:visible");
  await suggestion.getByRole("button", { name: "Join…" }).waitFor();
  await shot("01-machines");

  // And so does the workspace itself, where they are joined.
  await workspaceMark(crew, NAME).first().click();
  await sessionRow(crew, mySession).waitFor();
  const settings = await openSettings();
  await settings.locator("[data-join-suggestions]").getByText("looks like this same workspace").waitFor();
  await shot("02-suggested");
  await settings.getByRole("button", { name: "Join…" }).click();
  const dialog = window.getByRole("dialog", { name: "Join workspaces" });
  const text = dialog.getByRole("textbox", { name: "Description" });
  await waitFor(async () => (await text.inputValue()) === "The site and the emails of the spring launch.", { message: "it starts with this one's description" });
  const name = dialog.getByRole("textbox", { name: "Name" });
  assert.equal(await name.inputValue(), NAME);
  const uses = dialog.getByRole("checkbox", { name: /^Fake/ });
  assert.equal(await uses.getAttribute("aria-checked"), "true", "the account goes to all of its sessions unless unticked");
  await shot("03-join");

  await name.fill(JOINED);
  await dialog.getByRole("radio").nth(1).click();
  await dialog.getByRole("button", { name: /^Use the description of/ }).click();
  assert.equal(await text.inputValue(), "Everything about the launch.");
  await uses.click();
  await shot("04-chosen");
  await dialog.getByRole("button", { name: "Join", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await settings.locator("[data-join-suggestions]").waitFor({ state: "detached" });

  // One of the two on every machine, with the rules of both and no repeats.
  await workspaceMark(crew, JOINED).waitFor();
  await waitFor(async () => (await workspaceMark(crew, JOINED).locator("img").first().getAttribute("src", { timeout: 1000 }).catch(() => null))?.endsWith(ICON), {
    message: "it wears the icon picked, which was studio's",
  });
  await waitFor(async () => (await listThere()).some((row) => row.id === mine.id && row.name === JOINED), { message: "studio has the joined one" });
  assert.ok(!(await listHere()).some((row) => row.id === theirs.id), "the other is gone here");
  assert.ok(!(await listThere()).some((row) => row.id === theirs.id), "and there");
  for (const profile of [await profileHere(), await profileThere()]) {
    assert.equal(profile.description, "Everything about the launch.");
    assert.deepEqual(rulesOf(profile), ["Write in plain English", "Ask before publishing", "Keep a copy of every image"]);
  }
  assert.deepEqual((await account())!.workspaces, [], "left out: on in no workspace");
  await window.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });

  // The sessions of both are one list, each on its machine, and studio's folder is where it was.
  await sessionRow(crew, mySession).waitFor();
  await sessionRow(crew, theirSession).waitFor();
  assert.equal(await workspaceRail(crew).locator(`button[data-nav][aria-label="${JOINED}"]`).count(), 1);
  assert.equal((await listThere()).find((row) => row.id === mine.id)!.path, theirs.path);
});

test("a rule an agent on another machine asks for is approved here, and every machine has it", async () => {
  await sessionRow(crew, theirSession).click({ force: true });
  await composerOf(crew, theirSession).waitFor();
  await agentRuns(`rules add "${RULE}"`);
  const card = crew.window.locator('[data-confirm="pending"]:visible');
  await card.waitFor();
  assert.ok(!rulesOf(await profileHere()).includes(RULE), "nothing changes before the answer");
  await shot("05-card");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await crew.window.locator('[data-confirm="applied"]:visible').waitFor();
  await waitFor(async () => rulesOf(await profileThere()).includes(RULE), { message: "studio has the rule" });
  assert.equal(rulesOf(await profileHere()).filter((rule) => rule === RULE).length, 1, "once");
  await shot("06-approved");
});

test("a change made with full access lands at once on every machine, and is undone from the settings", async () => {
  const free = await remoteRequest<Session>(studio, "session_create", session(mine.id, SHOTS ? "Write the announcement for the press and the partners" : "Write the announcement", "full"));
  await sessionRow(crew, free).click({ force: true });
  await composerOf(crew, free).waitFor();
  await agentRuns(`set-description "The launch, from the first draft to the thank you note."`);
  await waitFor(async () => (await profileHere()).description.startsWith("The launch, from"), { message: "it changes here" });
  assert.equal(await crew.window.locator('[data-confirm="pending"]:visible').count(), 0, "nothing is asked");
  await waitFor(async () => (await profileThere()).description.startsWith("The launch, from"), { message: "and there" });
  for (const rule of SHOTS ? ["Name files by date", "Use only the approved colours", "Leave the budget sheet alone"] : []) {
    await agentRuns(`rules add "${rule}"`);
    await waitFor(async () => rulesOf(await profileHere()).includes(rule), { message: rule });
  }

  const settings = await openSettings();
  const list = settings.getByRole("list", { name: "Changes made by agents" });
  const row = list.locator('[data-change="description"]').first();
  await row.scrollIntoViewIfNeeded();
  await row.getByText(`on ${STUDIO}`).waitFor();
  await waitFor(async () => (await changes()).length === (SHOTS ? 5 : 2), { message: "each change is there" });
  await shot("07-changes");
  if (SHOTS) {
    await list.getByRole("button", { name: /^Show/ }).click();
    await row.getByRole("button", { expanded: false }).click();
    await row.scrollIntoViewIfNeeded();
    await shot("08-changes-open");
  }
  await row.getByRole("button", { name: "Undo" }).click();
  await row.getByText("Undone").waitFor();
  assert.equal((await profileHere()).description, "Everything about the launch.");
  await waitFor(async () => (await profileThere()).description === "Everything about the launch.", { message: "undone on studio too" });
  await waitFor(async () => (await settings.getByRole("textbox", { name: /description/i }).first().inputValue()) === "Everything about the launch.", {
    message: "the page shows it",
  });
  await shot("09-undone");
});

test("any other workspace can be joined by hand, into the one whose settings are open", async () => {
  const { window } = crew;
  const notes = await crew.request<Workspace>("workspace_create", { name: "Press notes", path: await crew.makeRepo("press-notes") });
  const old = await crew.request<Session>("session_create", session(notes.id, "Draft the quotes", "full"));
  await workspaceMark(crew, "Press notes").waitFor();
  const settings = window.getByRole("dialog", { name: "Workspace settings" });
  await settings.getByRole("button", { name: "Join with another workspace…" }).click();
  const dialog = window.getByRole("dialog", { name: "Join workspaces" });
  assert.ok(await dialog.getByRole("button", { name: "Join", exact: true }).isDisabled(), "nothing is picked yet");
  await shot("10-by-hand");
  await dialog.getByRole("combobox", { name: "Join with" }).click();
  await window.getByRole("option", { name: "Press notes" }).click();
  await waitFor(async () => (await dialog.getByRole("textbox", { name: "Description" }).inputValue()) === "Everything about the launch.", { message: "both are read" });
  await shot("11-by-hand-picked");
  await dialog.getByRole("button", { name: "Join", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await workspaceMark(crew, "Press notes").waitFor({ state: "detached" });
  await window.keyboard.press("Escape");
  await sessionRow(crew, old).waitFor();
  assert.ok(existsSync(notes.path), "its folder is where it was");
});
