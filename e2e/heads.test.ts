// The head of every page stands in one place: the same top, left edge, size and line, with or without a way back, a picture, buttons or a fact,
// whatever page and however deep, in the middle, on the right side and in Settings; and nothing of it moves on the way from one to another. The
// window is watched on every frame while a person goes through all the pages. A new page is one line of the lists below.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, test } from "node:test";
import { agentAtWork, type Agent } from "./agents.ts";
import { prepare } from "./browser.ts";
import { listInRegistry } from "./connectors.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";

const LONG = "A name so long that it does not fit in any window, and is cut at its end with nothing under it nor after it moved by a pixel";

let crew: Crew;
let ada: Agent;

/** A page: its title, and how it is gone to from the one before. */
type Stop = [title: string, go: () => Promise<unknown>];

const region = (name: string) => crew.window.getByRole("region", { name, exact: true });
const press = (name: string | RegExp, within = crew.window.locator("body")) => within.getByRole("button", { name, exact: true }).first().click();
const side = (name: string) => press(name, crew.window.getByRole("complementary", { name: "Sidebar" }));
const back = () => crew.window.getByRole("button", { name: /^Back to / }).last().click();
const key = (keys: string) => crew.window.keyboard.press(keys);
const menu = async (tab: string | RegExp, item: string) => {
  await crew.window.getByRole("tab", { name: tab }).click({ button: "right" });
  await crew.window.getByRole("menuitem", { name: item }).click();
};
const section = (settings: string, name: string) => press(name, crew.window.getByRole("navigation", { name: settings }));

const PLACES: Stop[] = [
  ["Library", () => side("Library")],
  ["Ada", () => press("Ada", region("Library"))],
  ["quote.zip", () => press("Open quote.zip", region("Ada"))],
  ["Ada", back],
  ["Library", back],
  ["Papers", () => press("Papers", region("Library"))],
  ["Kitchen", () => press("Kitchen", region("Papers"))],
  ["Papers", back],
  ["Library", back],
  ["From you", () => press("From you", region("Library"))],
  ["Library", back],
  ["Routines", () => side("Routines")],
  ["Digest", () => press("Digest", region("Routines"))],
  ["Routines", () => key("Escape")],
  [LONG, () => press(LONG, region("Routines"))],
  ["Routines", back],
  ["Services", () => side("Services")],
  ["New service", () => press("New service")],
  ["Services", back],
  ["Web", () => press("Web", region("Services"))],
  ["Services", back],
];
const SETTINGS: Stop[] = [
  ["Appearance", () => side("Settings")],
  ["Connectors", () => section("Settings", "Connectors")],
  [
    "Notes",
    async () => {
      await region("Connectors").getByRole("textbox", { name: "Search connectors" }).fill("Notes");
      await press("Notes", region("Connectors"));
    },
  ],
  ["Connectors", back],
  ["Add your own", () => press("Add your own")],
  ["Connectors", back],
  ["About", () => section("Settings", "About")],
  ["Devices", () => section("Settings", "Devices")],
  [hostname(), () => press(hostname(), region("Devices"))],
  ["Devices", back],
];
const WORKSPACE: Stop[] = [
  ["General", () => side("Workspace settings")],
  ["Context", () => section("Workspace settings", "Context")],
  ["Connectors", () => section("Workspace settings", "Connectors")],
  ["Rules", () => section("Workspace settings", "Rules")],
  ["Machines", () => section("Workspace settings", "Machines")],
];

before(async () => {
  crew = await prepare(await launchCrew());
  crew.window.setDefaultTimeout(30_000);
  // Without it there would be no computers in Devices.
  await crew.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("remotes:tailnet");
    ipcMain.handle("remotes:tailnet", () => ({ state: "running", account: "ana@example.com", message: null, devices: [] }));
  });
  await crew.window.evaluate(watchHeads);
});
after(() => crew?.close());
// One that failed leaves nothing open over the next.
afterEach(async () => {
  for (let at = 0; at < 4 && (await crew.window.locator(".win-settings, [role=dialog]").count()) > 0; at += 1) {
    await key("Escape");
    await crew.window.waitForTimeout(200);
  }
});

/** Runs in the window: looks at every head on every frame, and keeps what is not where the rule says. */
function watchHeads() {
  const wrong = new Set<string>();
  const seen = window as unknown as { headsWrong: Set<string>; headsFrames: number };
  seen.headsWrong = wrong;
  seen.headsFrames = 0;
  const off = (a: number, b: number) => Math.abs(a - b) > 0.5;
  const look = () => {
    seen.headsFrames += 1;
    for (const title of document.querySelectorAll<HTMLElement>("[role=region] h1")) {
      // One in a dialog goes on from the head of that.
      if (title.closest("[role=dialog]")) continue;
      const page = title.closest<HTMLElement>("[role=region]")!;
      if (!page.offsetWidth || page.scrollTop > 0) continue;
      const box = page.getBoundingClientRect();
      const [wide, column] = [page.clientWidth >= 560, page.closest(".win-settings") ? 864 : 1158];
      const at = title.getBoundingClientRect();
      const say = (what: string, is: number, rule: number) => off(is, rule) && wrong.add(`${title.textContent!.slice(0, 30)}, ${Math.round(box.width)} wide: ${what} is ${is.toFixed(1)}, and not ${rule.toFixed(1)}${what === "left" ? ` in ${page.offsetWidth}/${page.clientWidth}` : ""}`);
      // The room of a bar is kept, there or not: a page whose list scrolls by itself has it in its head.
      const room = title.closest<HTMLElement>("[role=region], [class*=scrollbar-gutter]")!;
      // A picture before the name starts where it would.
      const first = title.parentElement!.firstElementChild!.getBoundingClientRect();
      say("left", first.x - box.x - room.clientLeft, Math.max(0, (room.clientWidth - column) / 2) + (wide ? 32 : 16));
      say("top", at.y - box.y, wide ? 40 : 24);
      say("height", at.height, 32);
      say("size", parseFloat(getComputedStyle(title).fontSize), 24);
      const head = title.closest("header")!;
      const way = head.querySelector<HTMLElement>("[aria-label^='Back to ']")?.getBoundingClientRect();
      if (way) {
        say("way back's left", way.x - first.x, -6);
        say("way back's top", way.y - at.y, wide ? -36 : -24);
      }
      const row = title.parentElement!.parentElement!;
      for (const one of [...row.children].slice(1)) {
        const end = one.getBoundingClientRect();
        say("middle of what is at its right", end.y + end.height / 2 - at.y, 16);
      }
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  type Shift = PerformanceEntry & { sources: { node: Node | null }[] };
  new PerformanceObserver((list) => {
    for (const { sources } of list.getEntries() as Shift[])
      for (const { node } of sources) {
        const head = (node instanceof Element ? node : node?.parentElement)?.closest("[role=region] header");
        if (head) wrong.add(`${head.querySelector("h1")?.textContent?.slice(0, 30)}: ${(node as Element).tagName} moved`);
      }
  }).observe({ type: "layout-shift", buffered: false });
}

/** How wide the window is. What moves with it did not move by itself. */
async function wide(width: number) {
  await crew.app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setContentSize(width, 900), width);
  await waitFor(() => crew.window.evaluate((width) => innerWidth === width, width), { message: `it is ${width} wide` });
  await frames(6);
  await crew.window.evaluate(() => (window as unknown as { headsWrong: Set<string> }).headsWrong.clear());
}
async function frames(count: number) {
  const from = await crew.window.evaluate(() => (window as unknown as { headsFrames: number }).headsFrames);
  await crew.window.waitForFunction((to) => (window as unknown as { headsFrames: number }).headsFrames > to, from + count);
}

let shots = 0;
/** With E2E_SHOTS=<dir>, the head of each page as it is, to be laid over one another. */
async function shot(title: string) {
  if (!process.env.E2E_SHOTS) return;
  const box = await crew.window.getByRole("heading", { level: 1, name: title, exact: true }).last().evaluate((one) => {
    const { x, y, width } = one.closest("[role=region]")!.getBoundingClientRect();
    return { x, y, width, height: 130 };
  });
  await crew.window.screenshot({ path: path.join(process.env.E2E_SHOTS, `${String((shots += 1)).padStart(3, "0")}-${Math.round(box.width)}.png`), clip: box });
}

/** Goes through them, and says all that was wrong on the way. */
async function walk(stops: Stop[]) {
  for (const [title, go] of stops) {
    await go();
    await crew.window.getByRole("heading", { level: 1, name: title, exact: true }).last().waitFor();
    await frames(12);
    await shot(title);
  }
  const wrong = await crew.window.evaluate(() => {
    const { headsWrong } = window as unknown as { headsWrong: Set<string> };
    const said = [...headsWrong];
    headsWrong.clear();
    return said;
  });
  assert.deepEqual(wrong, []);
}

/** Keeps what a page asks for until it is let go, as on a slow machine. */
async function held(methods: string, act: () => Promise<unknown>) {
  await crew.window.evaluate((methods) => {
    const kept: (() => void)[] = [];
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string" && new RegExp(`"(${methods})"`).test(data)) return void kept.push(() => send.call(this, data));
      send.call(this, data);
    };
    (window as unknown as { letGo: () => void }).letGo = () => {
      WebSocket.prototype.send = send;
      for (const one of kept) one();
    };
  }, methods);
  await act();
  await crew.window.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
}

const list: Stop[] = [
  ["Library", () => side("Library")],
  ["Routines", () => side("Routines")],
  ["Services", () => side("Services")],
];

test("empty, and while it loads", async () => {
  await wide(1440);
  await held("routine_list|process_list|library_list|workspace_library", () => walk(list));
  await frames(20);
  await walk(list);
});

describe("with something in them", () => {
  before(async () => {
    const workspaceId = crew.workspaces[0]!.id;
    ada = await agentAtWork(crew, { name: "Ada", shown: false });
    const folder = path.join(crew.root, "papers");
    await mkdir(folder);
    await writeFile(path.join(folder, "quote.zip"), "x");
    const sent = await ada.tool("send_message", { to: "user", text: "Here it is", files: [path.join(folder, "quote.zip")] });
    assert.ok(sent.ok, sent.text);
    // Folders of the person's, one in another, and a file they gave.
    await side("Library");
    await region("Library").getByLabel("Files to add").setInputFiles({ name: "mine.txt", mimeType: "", buffer: Buffer.from("x") });
    for (const [on, name] of [["Library", "Papers"], ["Papers", "Kitchen"]] as const) {
      await press("Add", region(on));
      await crew.window.getByRole("menuitem", { name: "New folder" }).click();
      await region(on).getByRole("textbox", { name: "Name of the new folder" }).waitFor();
      await crew.window.keyboard.type(name);
      await key("Enter");
      await press(name, region(on));
    }
    await back();
    await back();
    await crew.request("bot_rules_save", { id: ada.session.id, add: Array.from({ length: 12 }, (_, at) => `Remember ${at}`), edit: [], remove: [] });
    const schedule = JSON.stringify({ kind: "daily", hour: 9, minute: 0, days: [] });
    // Enough of them to scroll: the bar of a page moves nothing either.
    for (const name of ["Digest", LONG, ...Array.from({ length: 30 }, (_, at) => `Routine ${at}`)])
      await crew.request("routine_upsert", { id: null, sessionId: ada.session.id, name, enabled: true, prompt: "x", schedule, nextRunAt: Date.now() + 86_400_000, createdBy: null });
    await crew.request("process_create", { workspaceId, name: "Web", command: "true", cwd: "", env: {}, autoRestart: false });
    listInRegistry(crew.userData, [{ name: "com.notes/mcp", title: "Notes", description: "Keeps them", publisher: "notes.com", remoteUrl: "https://mcp.notes.com/mcp" }]);
  });

  for (const width of [1440, 1920]) {
    test(`the places, in the middle of a window of ${width}`, async () => {
      await wide(width);
      await walk(PLACES);
      await walk([["Search", () => key("Control+Shift+F")]]);
    });
    test(`Settings, in a window of ${width}`, async () => {
      await wide(width);
      await walk(SETTINGS);
      await key("Escape");
      await walk(WORKSPACE);
      await key("Escape");
    });
  }

  test("the places, on the right side", async () => {
    await wide(1440);
    for (const tab of ["Library", "Routines", "Services", "Search"]) await menu(tab, "Move to the right side");
    await frames(20);
    await walk(PLACES);
  });

  test("History, on both sides", async () => {
    const open = async () => {
      await key("Control+k");
      await crew.window.getByRole("dialog").getByRole("combobox").fill("New browser tab");
      await crew.window.getByRole("option", { name: "New browser tab", exact: true }).click();
      await crew.window.getByRole("toolbar", { name: "Page" }).getByRole("button", { name: "More" }).click();
      await crew.window.getByRole("menuitem", { name: "History" }).click();
    };
    await walk([["History", open]]);
    await menu("History", "Move to the");
    await walk([["History", () => region("History").waitFor()]]);
  });
});
