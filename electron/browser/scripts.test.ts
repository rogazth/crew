import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { describe, expect, it } from "vitest";
import { heldForMain, isGoing } from "./leave";
import { createScripts } from "./scripts";

let ids = 100;
const ABORTED = -3;
function setup() {
  const did: string[] = [];
  const guest = Object.assign(new EventEmitter(), {
    id: ++ids,
    isDestroyed: () => false,
    getURL: () => "https://app.example/pay#step-2",
    mainFrame: { origin: "https://app.example" },
    reload: () => did.push("reload"),
    loadURL: async (url: string) => void did.push(`load ${url}`),
  });
  const state = { typed: false, posted: false, shut: false, popups: false };
  const contents = guest as unknown as WebContents;
  const scripts = createScripts({
    guestOf: () => contents,
    isTyped: () => state.typed,
    wasPosted: () => state.posted,
    hasPopups: (_, origins) => state.popups && origins.has("https://app.example"),
    closePopups: (_, origins) => did.push(["popups", ...origins].join(" ")),
    shut: (_, ran) => (state.shut = ran !== null),
    changed: () => {},
  });
  const note = () => scripts.note("browser:a", { machine: "local", name: "Ada", sessions: new Set(["s1"]), workspaceId: "w1", site: "app.example" });
  const now = () => scripts.list().map(({ state }) => state);
  return { scripts, guest, contents, state, did, note, now };
}

describe("a page an agent ran a script in", () => {
  it("is loaded again, with the windows it opened gone, and hears nothing until it is another", () => {
    const { scripts, did, note, guest, state, now } = setup();
    scripts.clean("browser:a");
    expect(did, "one it only read is let be").toEqual([]);
    note();
    expect(scripts.tabsOf("local", new Set(["s1"]))).toEqual(["browser:a"]);
    expect(scripts.tabsOf("devbox", new Set(["s1"]))).toEqual([]);
    scripts.clean("browser:a");
    expect(did).toEqual(["popups https://app.example", "reload"]);
    expect([state.shut, now()]).toEqual([true, ["loads"]]);
    scripts.clean("browser:a");
    expect(did, "it is on its way").toHaveLength(2);
    guest.emit("did-navigate");
    expect([state.shut, now(), scripts.has("browser:a")]).toEqual([false, [], false]);
  });

  it("stays shut when the load is called off, and is let be when there is nothing left of it", () => {
    const { scripts, note, guest, state, now } = setup();
    note();
    scripts.clean("browser:a");
    guest.emit("did-fail-load", {}, ABORTED, "", "", true);
    expect([state.shut, now()]).toEqual([true, ["asks"]]);
    scripts.answer("browser:a", true);
    guest.emit("did-fail-load", {}, ABORTED, "", "", false);
    expect(now(), "a frame's is nothing to it").toEqual(["loads"]);
    guest.emit("did-fail-load", {}, -105, "", "", true);
    expect([state.shut, now()]).toEqual([false, []]);
  });

  it("asks first when something is written in it, shut meanwhile, and says so for as long as they leave it", () => {
    const { scripts, did, note, state, now } = setup();
    note();
    state.typed = true;
    scripts.clean("browser:a");
    expect(did).toEqual(["popups https://app.example"]);
    expect(scripts.list()).toEqual([{ tab: "browser:a", name: "Ada", state: "asks" }]);
    expect(state.shut).toBe(true);
    scripts.answer("browser:a", false);
    expect([now(), did.length, state.shut]).toEqual([["left"], 1, false]);
    // The next Stop asks again, and a new script starts it all anew.
    scripts.clean("browser:a");
    expect(now()).toEqual(["asks"]);
    scripts.answer("browser:a", false);
    note();
    expect(now()).toEqual([]);
    scripts.clean("browser:a");
    scripts.answer("browser:a", true);
    expect(did.at(-1)).toBe("reload");
  });

  it("asks as well when the page itself says it has something to lose, and goes on a yes whatever it says", () => {
    const { scripts, note, contents, now } = setup();
    note();
    scripts.clean("browser:a");
    expect(isGoing(contents)).toBe(false);
    expect(heldForMain(contents)).toBe(true);
    expect(now()).toEqual(["asks"]);
    // A leave of the person's own is not main's to answer.
    expect(heldForMain(contents)).toBe(false);
    scripts.answer("browser:a", true);
    expect(isGoing(contents)).toBe(true);
  });

  it("is still one while a window it opened is there, wherever it went", () => {
    const { scripts, note, guest, state } = setup();
    note();
    state.popups = true;
    guest.emit("did-navigate");
    expect(scripts.has("browser:a")).toBe(true);
    scripts.clean("browser:a");
    state.popups = false;
    guest.emit("did-navigate");
    expect(scripts.has("browser:a")).toBe(false);
  });

  it("knows the windows by each origin one ran in, also once the page is elsewhere", () => {
    const { scripts, did, note, guest, state } = setup();
    note();
    state.popups = true;
    guest.mainFrame.origin = "https://other.example";
    guest.emit("did-navigate");
    note();
    scripts.clean("browser:a");
    expect(did).toEqual(["popups https://app.example https://other.example", "reload"]);
  });

  it("is loaded once more when a window got back to it as it went", () => {
    const { scripts, did, note, guest, state, now } = setup();
    note();
    scripts.clean("browser:a");
    did.length = 0;
    state.popups = true;
    guest.emit("did-navigate");
    expect([did, state.shut, now()]).toEqual([["popups https://app.example", "reload"], true, ["loads"]]);
    state.popups = false;
    guest.emit("did-navigate");
    expect([state.shut, scripts.has("browser:a")]).toEqual([false, false]);
  });

  it("left at work, is still one while a window it can be in is there, and closes it when they reload", () => {
    const { scripts, did, note, guest, state, now } = setup();
    note();
    state.typed = true;
    scripts.clean("browser:a");
    scripts.answer("browser:a", false);
    state.popups = true;
    guest.emit("did-navigate");
    expect(now()).toEqual(["left"]);
    did.length = 0;
    scripts.answer("browser:a", true);
    expect(did).toEqual(["popups https://app.example", "reload"]);
  });

  it("never sends a form again", () => {
    const { scripts, did, note, state } = setup();
    note();
    state.posted = true;
    scripts.clean("browser:a");
    expect(did.at(-1)).toBe("load https://app.example/pay");
  });
});
