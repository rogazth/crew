// What the notices' specs share: the ones of the system, kept instead of shown, the window's own, and what makes news.
import type { Process } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import { launchBrowser } from "./browser.ts";
import { waitFor, type Crew, type LaunchOptions } from "./harness.ts";

type Note = { title: string; body: string; emit: (event: string) => void };
type Kept = { up: Note[]; all: string[]; badges: number[] };

/** An app whose system shows nothing: what it is given is kept. The window stays the one the person is in until `leave`. */
export async function launchQuiet(options?: LaunchOptions): Promise<Crew> {
  return quiet(await launchBrowser(options));
}

export async function quiet(crew: Crew): Promise<Crew> {
  await crew.app.evaluate(({ app, BrowserWindow, Notification }) => {
    const notes = { up: [] as Note[], all: [] as string[], badges: [] as number[] };
    Object.assign(globalThis, { crewNotes: notes });
    // Under Xvfb nobody would show one.
    Notification.isSupported = () => true;
    Notification.prototype.show = function (this: Electron.Notification) {
      notes.up.push(this as unknown as Note);
      notes.all.push(`${this.title}: ${this.body}`);
      this.emit("show");
    };
    Notification.prototype.close = function (this: Electron.Notification) {
      notes.up = notes.up.filter((note) => note !== (this as unknown as Note));
    };
    app.setBadgeCount = (count) => Boolean(notes.badges.push(count ?? 0));
    // A click brings the window up: the person is in it.
    BrowserWindow.prototype.show = () => {};
    BrowserWindow.prototype.focus = function (this: Electron.BrowserWindow) {
      this.emit("focus");
    };
    app.focus = () => {};
  });
  await listenSounds(crew);
  // Its code comes when the window has nothing else to do.
  await region(crew).waitFor({ state: "attached" });
  return crew;
}

/** The sounds are written down, and not heard. */
async function listenSounds(crew: Crew) {
  await crew.window.evaluate(() => {
    const sounds: string[] = [];
    Object.assign(window, { crewSounds: sounds });
    HTMLMediaElement.prototype.play = async function () {
      sounds.push(/([a-z-]+)-[\w-]{8}\.wav/.exec(this.src)?.[1] ?? this.src);
    };
  });
}
export const sounds = (crew: Crew) => crew.window.evaluate(() => (window as unknown as { crewSounds: string[] }).crewSounds.splice(0));

const move = (crew: Crew, event: "blur" | "focus") => crew.app.evaluate(({ BrowserWindow }, name) => void BrowserWindow.getAllWindows()[0]!.emit(name), event);
/** The person goes to another app, and comes back. */
export const leave = (crew: Crew) => move(crew, "blur");
export const comeBack = (crew: Crew) => move(crew, "focus");

/** The system's notices that are up, and all there were. */
export const system = (crew: Crew) => crew.app.evaluate(() => (globalThis as unknown as { crewNotes: Kept }).crewNotes.up.map((note) => `${note.title}: ${note.body}`));
export const systemEver = (crew: Crew) => crew.app.evaluate(() => (globalThis as unknown as { crewNotes: Kept }).crewNotes.all);
export const badge = (crew: Crew) => crew.app.evaluate(() => (globalThis as unknown as { crewNotes: Kept }).crewNotes.badges.at(-1) ?? 0);
/** Presses the last one, and with that it is gone. */
export const clickNote = (crew: Crew) => crew.app.evaluate(() => (globalThis as unknown as { crewNotes: Kept }).crewNotes.up.pop()!.emit("click"));

export const region = (crew: Crew) => crew.window.getByRole("region", { name: "Notifications" });
export const toast = (crew: Crew, name?: string | RegExp) => region(crew).getByRole("dialog", name === undefined ? undefined : { name });
/** The window's own as they read, the newest first. */
export const toasts = (crew: Crew) =>
  region(crew)
    .locator(".notice:not([data-ending-style], [inert])")
    .evaluateAll((all: HTMLElement[]) => all.map((one) => [...one.querySelectorAll(".truncate")].map((line) => line.textContent).join(": ")));

export async function toastsAre(crew: Crew, said: string[], timeout?: number) {
  await waitFor(async () => (await toasts(crew)).join("\n") === said.join("\n"), { message: `the toasts are ${JSON.stringify(said)}`, ...(timeout && { timeout }) }).catch(async (error: Error) => {
    throw new Error(`${error.message}; they are ${JSON.stringify(await toasts(crew))}`);
  });
}
export async function systemIs(crew: Crew, said: string[]) {
  await waitFor(async () => (await system(crew)).join("\n") === said.join("\n"), { message: `the system shows ${JSON.stringify(said)}` }).catch(async (error: Error) => {
    throw new Error(`${error.message}; it shows ${JSON.stringify(await system(crew))}`);
  });
}

type Ask = <T>(method: string, params?: object) => Promise<T>;

/** A service, by the machine `ask` reaches. It is not started. */
export const makeService = (ask: Ask, workspace: Pick<Workspace, "id">, name: string, command: string, autoRestart = false) =>
  ask<Process>("process_create", { workspaceId: workspace.id, name, command, autoRestart });
export const startService = (ask: Ask, { workspaceId, id }: Process, worktree?: string) => ask<Process>("process_start", { workspaceId, id, ...(worktree && { worktree }) });

export const makeChat = (ask: Ask, workspace: Pick<Workspace, "id">, name: string, more: Partial<Session> = {}) =>
  ask<Session>("session_create", { workspaceId: workspace.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null, ...more });
/** Writes to a chat from outside this window, so it says nothing of where the person is. */
export const write = (ask: Ask, { id }: Pick<Session, "id">, cwd: string, text: string) => ask("turn_start", { sessionId: id, cwd, text, nonce: crypto.randomUUID() });
