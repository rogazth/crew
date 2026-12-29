// A bot's face is its machine's: given in a window of another computer, it is the same in a window of that machine itself, here a phone's. It is
// drawn from the first moment, also while the machine is off. With E2E_REMOTE_CREWD that machine is an older crewd.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { bloubOf } from "../src/lib/bloubSet.ts";
import { writeFace, type Face } from "../src/lib/botFace.ts";
import type { Session } from "../src/lib/types.ts";
import { addRemote, launchCrew, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { goToMachine } from "./terminals.ts";

let crew: Crew;
let attic: RemoteDaemon;
let phone: Phone | null = null;
let ada: Session;
let bob: Session;
const bobs: Face = { shape: "ghost", coat: "matrix", look: "firm", view: "up", body: "#335544", eyes: "#ffeecc" };

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
  attic = await addRemote(crew, "attic");
  const workspace = await goToMachine(crew, attic, await crew.makeRepo("orchard"), "Orchard");
  const make = (name: string) => remoteRequest<Session>(attic, "session_create", { workspaceId: workspace.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  ada = await make("Ada");
  bob = await make("Bob");
  // From before faces were kept on their machines; and one that another window gave.
  await crew.request("state_set", { key: "bot:faces", value: JSON.stringify({ [ada.id]: { style: "moods", seed: "old" } }) });
  await remoteRequest(attic, "state_set", { key: "bot:faces", value: JSON.stringify({ [bob.id]: { seed: writeFace(bobs) } }) });
  await crew.window.reload();
  await row(crew.window, "Ada").waitFor();
});
after(async () => {
  await phone?.close();
  await attic?.stop();
  await crew?.close();
});

const row = (page: Page, name: string) => page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: new RegExp(`^${name}`) }).first();
/** Its parts, once it is drawn. */
async function faceIn(scope: Locator) {
  await scope.locator("[data-face] canvas").first().waitFor();
  return scope.locator("[data-face]").first().getAttribute("data-face");
}
const kept = async (ask: <T>(method: string, params: object) => Promise<T>) => JSON.parse((await ask<string | null>("state_get", { key: "bot:faces" })) ?? "{}") as Record<string, object>;
const onAttic = <T,>(method: string, params: object) => remoteRequest<T>(attic, method, params);

/** What is changed of the bot whose chat is open. */
const profile = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true }).getByRole("button", { name: "Profile" }).first().click();

/** Every face Ada is drawn with from the moment the window opens. */
const watchFaces = (page: Page) =>
  page.addInitScript(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = [] as string[]);
    const look = () => {
      const ada = [...document.querySelectorAll('[aria-label="Sidebar"] button')].find((one) => one.textContent?.startsWith("Ada"));
      const face = ada?.querySelector<HTMLElement>("[data-face]")?.dataset.face;
      if (face && seen.at(-1) !== face) seen.push(face);
      requestAnimationFrame(look);
    };
    look();
  });
const seenIn = (page: Page) => page.evaluate(() => (window as unknown as { seen: string[] }).seen);

test("one given here is kept on the bot's machine, and a window of that machine draws the same", async () => {
  const { window } = crew;
  assert.equal(await faceIn(row(window, "Ada")), writeFace(bloubOf("old")), "until one is given it is the one this computer had");
  assert.equal(await faceIn(row(window, "Bob")), writeFace(bobs));
  assert.deepEqual(Object.keys(await kept(onAttic)), [bob.id], "which is not copied by itself");

  await row(window, "Ada").click();
  await profile();
  await window.getByRole("button", { name: "Edit face" }).click();
  const options = window.getByRole("dialog", { name: "Ada, settings" });
  const { shape } = bloubOf("old");
  const radio = options.getByRole("radiogroup", { name: "Shape" }).locator(`[role=radio][aria-label="${shape === "ghost" ? "Cloud" : "Ghost"}"]`);
  const chosen = await faceIn(radio);
  await radio.click();
  await waitFor(async () => (await kept(onAttic))[ada.id], { message: "its machine has it" });
  assert.deepEqual(await kept(onAttic), { [bob.id]: { seed: writeFace(bobs) }, [ada.id]: { seed: chosen } }, "the others stay");
  assert.deepEqual(await kept(crew.request), { [ada.id]: { style: "moods", seed: "old" } }, "this computer's is not touched");
  await window.keyboard.press("Escape");
  await options.getByRole("button", { name: "Edit face" }).waitFor();
  await window.keyboard.press("Escape");
  await options.waitFor({ state: "detached" });
  assert.equal(await faceIn(row(window, "Ada")), chosen);

  phone = await openPhone(crew, () => ({ url: `ws://127.0.0.1:${attic.port}`, token: attic.token }));
  const { page } = phone;
  await waitFor(async () => {
    const faces = await page.locator("[data-face]").evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.face));
    return faces.includes(chosen!) && faces.includes(writeFace(bobs));
  }, { message: "both are the same there" });
  assert.deepEqual(phone.errors, []);
});

test("one is drawn from the first moment, with its machine off too, and is the same once it is back", async () => {
  const { window } = crew;
  const face = await faceIn(row(window, "Ada"));
  await watchFaces(window);
  await window.reload();
  await faceIn(row(window, "Ada"));
  await window.waitForTimeout(1500);
  assert.deepEqual(await seenIn(window), [face]);

  await attic.stop();
  await window.reload();
  await faceIn(row(window, "Ada"));
  await row(window, "Ada").click();
  await profile();
  const off = window.getByRole("dialog").getByText("attic is off");
  await off.waitFor({ timeout: 20_000 });
  await attic.start();
  await off.waitFor({ state: "hidden", timeout: 30_000 });
  await window.waitForTimeout(1000);
  assert.deepEqual(await seenIn(window), [face]);
});
