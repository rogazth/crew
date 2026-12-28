// What the terminal specs share: the ways into one, and what can be seen of it. What a shell did is read from the files it made, and
// what is on its screen through ⌘F: with a graphics card the screen is a picture.
import { existsSync, readFileSync } from "node:fs";
import { MOD, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { remoteRequest } from "./harness.ts";
import type { Workspace } from "../src/lib/types.ts";

export type Side = "middle" | "right";

const stripOf = (crew: Crew, side: Side) => crew.window.getByRole("tablist", { name: side === "right" ? "Right side tabs" : "Tabs", exact: true });
const pageOf = (crew: Crew, side: Side) => crew.window.getByRole("tabpanel", { name: side === "right" ? "Open tab on the right side" : "Open tab", exact: true });
/** The terminal on that side. */
export const terminalOn = (crew: Crew, side: Side = "right") => pageOf(crew, side).getByRole("group", { name: /^Terminal/ });
/** What is said over it. */
export const wordsOn = (crew: Crew, side: Side = "right") => pageOf(crew, side).getByRole("status").or(pageOf(crew, side).getByRole("alert"));
export const pageButton = (crew: Crew, name: string, side: Side = "right") => pageOf(crew, side).getByRole("button", { name, exact: true });
export const tabNamed = (crew: Crew, name: string, side: Side = "right") => stripOf(crew, side).getByRole("tab", { name, exact: true });

/** A side's tabs, the open one in brackets. */
export const tabsOn = (crew: Crew, side: Side = "right") =>
  stripOf(crew, side)
    .getByRole("tab")
    .evaluateAll((tabs: HTMLElement[]) => tabs.map((tab) => (tab.ariaSelected === "true" ? `[${tab.title}]` : tab.title)).join(" "));
export async function tabsAre(crew: Crew, said: string, side: Side = "right") {
  let now = "";
  await waitFor(async () => (now = await tabsOn(crew, side)) === said, { message: `the tabs are ${said}` }).catch((error: Error) => {
    throw new Error(`${error.message}, but ${now}`);
  });
}

const hasKeys = (crew: Crew, side: Side) => terminalOn(crew, side).evaluate((page) => page.contains(document.activeElement));

/** Opens a terminal, as a person does: from the new tab of the right side, or the palette. Its shell reads what is typed. */
export async function openTerminal(crew: Crew, side: Side = "right") {
  if (side === "right") {
    // It closes with its last tab.
    const show = crew.window.getByRole("button", { name: "Show the right side" });
    if (await show.isVisible()) await show.click();
    const plus = stripOf(crew, side).locator("xpath=../..").getByRole("button", { name: "New tab", exact: true });
    if (await plus.isEnabled()) await plus.click();
    await pageOf(crew, side).getByRole("option", { name: "Terminal", exact: true }).click();
  } else {
    // Not in a terminal: there the keys are the shell's.
    await crew.window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await crew.window.keyboard.press(`${MOD}+k`);
    await crew.window.getByRole("dialog").getByRole("combobox").fill("New terminal");
    await crew.window.getByRole("option", { name: "New terminal", exact: true }).waitFor();
    await crew.window.keyboard.press("Enter");
  }
  await terminalOn(crew, side).waitFor();
  await waitFor(() => hasKeys(crew, side), { message: "the terminal has the keys" });
}

/** Gives a side's terminal the keys. */
export async function goTo(crew: Crew, side: Side = "right") {
  await terminalOn(crew, side).click({ position: { x: 60, y: 30 } });
  await waitFor(() => hasKeys(crew, side), { message: "the terminal has the keys" });
}

/** Types a line in the terminal that has the keys. */
export async function runLine(crew: Crew, line: string) {
  await crew.window.keyboard.type(line);
  await crew.window.keyboard.press("Enter");
}

/** Runs a line that writes a file, and what is in it then. */
export async function answerTo(crew: Crew, command: string, name = "answer"): Promise<string> {
  const file = `${crew.root}/${name}-${Math.random().toString(36).slice(2)}`;
  await runLine(crew, `(${command}) > ${file}.part; mv ${file}.part ${file}`);
  await waitFor(() => existsSync(file), { message: `"${command}" ran`, timeout: 15_000 });
  return readFileSync(file, "utf8").trim();
}

/** How many times a text is on a terminal's screen and in what is over it. */
export async function timesSeen(crew: Crew, text: string, side: Side = "right"): Promise<number> {
  const field = pageOf(crew, side).getByRole("textbox", { name: "Find in terminal" });
  await goTo(crew, side);
  await crew.window.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+Shift+f");
  await field.fill(text);
  const said = pageOf(crew, side).getByRole("search").getByRole("status");
  await waitFor(async () => (await said.innerText()) !== "", { message: "it looked" });
  const count = Number(/of (\d+)/.exec(await said.innerText())?.[1] ?? 0);
  await field.press("Escape");
  return count;
}
export const sees = (crew: Crew, text: string, side: Side = "right") => waitFor(async () => (await timesSeen(crew, text, side)) > 0, { message: `"${text}" is on the screen`, interval: 200 });

/** A workspace on a folder of that machine, gone to. */
export async function goToMachine(crew: Crew, remote: RemoteDaemon, dir: string, name: string): Promise<Workspace> {
  const workspace = await remoteRequest<Workspace>(remote, "workspace_create", { name, path: dir });
  await crew.reload();
  await crew.window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await crew.window.keyboard.press(`${MOD}+k`);
  await crew.window.getByRole("dialog").getByRole("combobox").fill(name);
  await crew.window.getByRole("option", { name, exact: true }).first().click();
  await crew.window.getByRole("button", { name: `Workspace: ${name}` }).or(crew.window.getByRole("complementary", { name: "Sidebar" }).getByText(name, { exact: true })).first().waitFor();
  return workspace;
}

/**
 * Hears what shells print as it comes to the window, which draws no frames while it is hidden: neither its screen nor Playwright's own
 * press tells how long a terminal takes. From before the window opens its sockets: the next reload does. The answer waits for a prompt,
 * and says how long it took since the last press in the window, or since `from`.
 */
export async function hearPrompts(crew: Crew) {
  let heard: { at: number; text: string }[] = [];
  crew.window.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") heard.push({ at: Date.now(), text: payload.subarray(4).toString() });
    }),
  );
  await crew.window.addInitScript(() => addEventListener("click", () => Object.assign(window, { pressed: Date.now() }), true));
  return async (from?: number) => {
    const since = from ?? (await crew.window.evaluate(() => (window as unknown as { pressed: number }).pressed));
    const first = () => heard.find(({ at, text }) => at >= since && /[$#%]\s*$/.test(text));
    await waitFor(first, { message: "a prompt comes", interval: 5, timeout: 20_000 });
    const took = first()!.at - since;
    heard = [];
    return took;
  };
}
