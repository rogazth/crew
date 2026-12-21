// An agent gives its workspace an icon when the user asks in chat. Without full
// autonomy a card shows the one it has beside the one proposed and nothing
// changes until the user answers; what is applied is the image the card showed.
// With full autonomy it changes at once. The rail wears it with no reload.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { WorkspaceIcon } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import { launchCrew, newSession, sendInChat, sessionRow, turnOver, waitFor, workspaceMark, type Crew } from "./harness.ts";

const CREW = path.join(fileURLToPath(new URL("..", import.meta.url)), "target/debug/crew");

const svg = (box: string, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${body}</svg>\n`;
const square = (fill: string) => svg("0 0 64 64", `<rect width="64" height="64" rx="14" fill="${fill}"/><circle cx="32" cy="32" r="14" fill="#fff"/>`);
/** Drawn on nothing: the window shows through. */
const CLEAR = svg("0 0 64 64", `<path d="M32 6 58 54H6Z" fill="none" stroke="#e11d48" stroke-width="8" stroke-linejoin="round"/>`);
const WIDE = svg("0 0 600 80", `<rect width="600" height="80" rx="16" fill="#0891b2"/><circle cx="60" cy="40" r="22" fill="#fff"/>`);
/** A path longer than the card is wide. */
const LONG = "brand/exports/2026/for-the-window/atelier-mark-outline-with-no-background-final-version.svg";

let crew: Crew;
let asks: Session;
let acts: Session;

before(async () => {
  crew = await launchCrew({
    repos: [
      { name: "atelier", files: { "README.md": "# atelier\n", "brand/mark.svg": square("#4f46e5"), [LONG]: CLEAR, "brand/wide.svg": WIDE } },
    ],
  });
  acts = await newSession(crew, atelier().id);
  await crew.request("settings_set", { key: "providers:default", scope: "global", value: JSON.stringify({ provider: "claude", model: "", effort: "", access: "auto" }) });
  asks = await newSession(crew, atelier().id);
});

after(async () => {
  await crew?.close();
});

const atelier = (): Workspace => {
  const [workspace] = crew.workspaces;
  assert.ok(workspace);
  return workspace;
};

const icon = () => crew.request<WorkspaceIcon>("workspace_icon_get", { id: atelier().id });

/** What the rail's mark draws: an image's data URL, or null for the initials. */
const railImage = () =>
  workspaceMark(crew, "atelier")
    .locator("img")
    .first()
    .getAttribute("src", { timeout: 1000 })
    .catch(() => null);

const dataUrl = (text: string) => `data:image/svg+xml;base64,${Buffer.from(text).toString("base64")}`;

/** The copies kept of images waiting for an answer. */
const copies = async () => {
  const dir = path.join(crew.userData, "workspace-icons", "proposed");
  return existsSync(dir) ? readdir(dir) : [];
};

/** The user asks in chat, and the agent calls the tool in that turn. */
async function setIcon(args: string) {
  await sendInChat(crew, `!${CREW} workspace set-icon ${args}`);
  await turnOver(crew);
}

const pending = () => crew.window.locator('[data-confirm="pending"]:visible');
const settled = (state: string) => crew.window.locator(`[data-confirm="${state}"]:visible`).last();
const proposed = () =>
  pending()
    .getByRole("img", { name: "Proposed icon" })
    .locator("img")
    .getAttribute("src", { timeout: 5000 });

/** The window in light and dark, when E2E_SHOTS names a folder. */
async function shots(name: string) {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  for (const scheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme: scheme });
    // The colours fade from one to the other, and the turn's reply is still being written.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await crew.window.screenshot({ path: path.join(dir, `${name}-${scheme}.png`) });
  }
  await crew.window.emulateMedia({ colorScheme: null });
}

test("the card shows the icon proposed beside the initials, and approving it reaches the rail", async () => {
  await waitFor(async () => (await icon()).image !== undefined, { message: "crewd answers" });
  await crew.request("workspace_icon_set", { id: atelier().id, choice: "initials" });
  await crew.reload();
  assert.equal(await railImage(), null);

  await setIcon("repo --path brand/mark.svg");
  await pending().waitFor();
  assert.equal(await proposed(), dataUrl(square("#4f46e5")));
  assert.match((await pending().textContent()) ?? "", /Wants to change the workspace's icon.*brand\/mark\.svg/);
  assert.equal((await copies()).length, 1, "a copy is kept while it waits");
  assert.equal(await railImage(), null, "nothing changes before the answer");
  await shots("1-from-initials");

  // The file changes while the card waits: what was seen is what is applied.
  await writeFile(path.join(atelier().path, "brand/mark.svg"), square("#ff0000"));
  await pending().getByRole("button", { name: "Change", exact: true }).click();
  await waitFor(async () => (await railImage()) === dataUrl(square("#4f46e5")), { message: "the rail wears the image the card showed" });
  assert.equal(await settled("applied").textContent(), "Workspace icon changed");
  assert.deepEqual(await copies(), [], "the copy goes with the answer");
  await shots("2-applied");
});

test("keeping it as is changes nothing, and a newer proposal replaces the one waiting", async () => {
  const worn = await railImage();
  await setIcon(`repo --path ${LONG}`);
  await waitFor(async () => (await proposed()) === dataUrl(CLEAR), { message: "the first proposal" });
  await shots("3-transparent");

  await setIcon("upload --file brand/wide.svg");
  await waitFor(async () => (await pending().count()) === 1 && (await proposed()) === dataUrl(WIDE), { message: "the newer proposal alone waits" });
  assert.equal(await settled("replaced").textContent(), "Replaced by a newer request");
  assert.equal((await copies()).length, 1, "the replaced one's copy is gone");
  await shots("4-wide");

  await pending().getByRole("button", { name: "Keep as is" }).click();
  await settled("declined").waitFor();
  assert.equal(await settled("declined").textContent(), "Kept as is");
  assert.deepEqual(await copies(), []);
  assert.equal(await railImage(), worn);
});

test("going back to the initials shows them, and a card outlives a reload", async () => {
  await setIcon("initials");
  await pending().waitFor();
  await crew.reload();
  await sessionRow(crew, asks).first().click({ force: true });
  await pending().waitFor();
  assert.equal(await pending().getByRole("img", { name: "Proposed icon" }).textContent(), "A");
  await shots("5-back-to-initials");
  await pending().getByRole("button", { name: "Change", exact: true }).click();
  await waitFor(async () => (await railImage()) === null, { message: "the rail goes back to the initials" });
  assert.equal(await settled("applied").textContent(), "Workspace icon back to its initials");
  await shots("6-answered");
});

test("with full autonomy it changes at once, with no card", async () => {
  await sessionRow(crew, acts).first().click({ force: true });
  await setIcon("upload --file brand/wide.svg");
  await waitFor(async () => (await railImage()) === dataUrl(WIDE), { message: "the rail wears it with no answer and no reload" });
  assert.equal(await crew.window.locator("[data-confirm]:visible").count(), 0);
  await shots("7-full-autonomy");
});
