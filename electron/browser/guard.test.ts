import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STOPPED, type BrowserCall } from "./agent-tools";
import { BARRED, createGuard, DECLINED, NO_ANSWER, NO_SITE, NOBODY, STOP_MS, UNKNOWN } from "./guard";
import { LEAVE_MOST_MS, LEAVE_MS, type LeaveAsk } from "../../src/lib/browser/bridge";
import type { Who } from "./leaves";
import type { Left } from "./scripts";
import { IN_CONTROL, QUIET_MS } from "./holds";

beforeEach(() => void vi.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => void vi.useRealTimers());

const TAB = "browser:a";
const caller = (sessionId: string, more: object = {}) => ({ sessionId, name: sessionId.toUpperCase(), parents: [], turnMs: 0, ...more });
let ids = 0;

/** A guard over a window with one page, on whatever address `page.url` says. */
function setup() {
  const page = { url: "https://mail.example/inbox", origin: "null", title: "Inbox" };
  const cleaned: string[] = [];
  const noted = new Map<string, Left>();
  const told: string[] = [];
  const ended: string[] = [];
  const state: { used: number; stands: BrowserCall["stands"] } = { used: 0, stands: undefined };
  const guard = createGuard({
    whereIs: (tab) => (tab === TAB ? page : null),
    usedAt: () => state.used,
    aliasOf: (machine) => ({ local: null, devbox: "devbox" })[machine],
    isNear: async (host) => /localhost$|^127\.|^192\.168\.|^nas\.example$/.test(host),
    end: (tab) => void ended.push(tab),
    closePopups: () => void cleaned.push("windows"),
    tell: async (machine, method) => void told.push(`${machine} ${method}`),
    scripts: () => ({ note: (tab: string, left: Left) => noted.set(tab, left), clean: (tab: string) => (noted.delete(tab), cleaned.push(tab)), running: () => [...noted], has: (tab: string) => noted.has(tab), tabs: () => [...noted.keys()], of: (tab: string) => noted.get(tab), tabsOf: () => [], answer: () => {}, list: () => [] }) as never,
    onHolds: () => {},
    changed: () => {},
  });
  type Sent = { machine?: string; by?: object | null; args?: Record<string, unknown>; own?: boolean; workspace?: string; tab?: string; timeoutMs?: number; signal?: AbortSignal };
  /** What a call comes to: "runs", or why not. */
  const send = async (tool: string, { machine = "local", by = caller("s1"), args = {}, own = false, workspace = "w1", tab = TAB, timeoutMs, signal = new AbortController().signal }: Sent = {}): Promise<string> => {
    const call = { callId: ++ids, tab, tool, args, page: { context: workspace, url: page.url, title: page.title }, ...(by && { caller: by }), ...(timeoutMs && { timeoutMs }) } as BrowserCall;
    const passed = await guard.check(machine, call, workspace, (_: Who) => own, () => {}, signal);
    if (typeof passed !== "string") state.stands = passed.stands;
    return typeof passed === "string" ? passed : "runs";
  };
  const asks = (): LeaveAsk[] => guard.say().asks;
  /** Sends one that is asked about, and answers it. */
  const asked = async (answer: "allow" | "any" | "deny", tool: string, sent: Sent = {}) => {
    const sending = send(tool, sent);
    await vi.waitFor(() => expect(asks()).toHaveLength(1));
    const [ask] = asks();
    guard.answer(ask!.id, answer);
    return { ask: ask!, came: await sending };
  };
  return { guard, page, state, send, asks, asked, cleaned, noted, told, ended };
}

describe("whom main lets in", () => {
  it("is nobody who does not say who they are, whatever its crewd let through", async () => {
    const { guard, send, asks } = setup();
    for (const by of [null, {}, { sessionId: "" }, { sessionId: 7 }, { name: "Ada" }]) for (const tool of ["browser_snapshot", "browser_evaluate", "open_tab", "close_tab"]) expect(await send(tool, { by, args: { url: "https://mail.example/" } })).toBe(NOBODY);
    // A lease that names nobody is the machine's own person, who is not here.
    guard.leases("devbox", [{ tab: TAB, holder: "you" }]);
    expect(await send("browser_snapshot", { by: null, machine: "devbox" })).toBe(NOBODY);
    expect(asks()).toEqual([]);
  });

  it("asks of a session it has no yes for, and goes by the yes that is given here", async () => {
    const { asked, send, page } = setup();
    const { ask, came } = await asked("allow", "browser_snapshot");
    expect(ask).toMatchObject({ machine: "local", sessionId: "s1", sessionName: "S1", site: "mail.example", title: "Inbox", tab: TAB, why: "site", near: false, signsIn: false });
    expect(came).toBe("runs");
    expect(await send("browser_click")).toBe("runs");
    page.url = "https://www.mail.example/sent";
    expect(await send("browser_snapshot")).toBe("runs");
  });

  it("asks for an older crewd too, by the session its lease names", async () => {
    const { guard, send, asks, asked } = setup();
    guard.leases("devbox", [{ tab: TAB, holder: "Old", sessionId: "s7" }]);
    const old = { by: null, machine: "devbox", timeoutMs: 35_000 };
    // It gives up at its time, so it is answered before, and the card stays for its next call.
    const waiting = send("browser_snapshot", old);
    await vi.waitFor(() => expect(asks()).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(32_000);
    expect(await waiting).toBe(NO_ANSWER);
    expect(asks()).toHaveLength(1);
    expect((await asked("allow", "browser_snapshot", old)).came).toBe("runs");
    expect(asks()).toEqual([]);
  });

  it("does not ask of a session the window does not know", async () => {
    const { guard, send, asks } = setup();
    const sending = send("browser_snapshot", { by: caller("s5") });
    await vi.waitFor(() => expect(asks()).toHaveLength(1));
    guard.answer(asks()[0]!.id, "unknown");
    expect(await sending).toBe(UNKNOWN);
  });
});

describe("a no", () => {
  const chief = { by: caller("child", { parents: ["lead", "head"] }) };

  it("stands turn after turn, for whoever the chat starts, until the person writes there", async () => {
    const { guard, send, asks, asked } = setup();
    expect((await asked("deny", "browser_snapshot", chief)).came).toBe(DECLINED);
    for (const hours of [0, 1, 24]) {
      vi.advanceTimersByTime(hours * 3_600_000);
      // Another that is started for it, and the head itself, ask for the same.
      for (const by of [chief.by, caller("child2", { parents: ["head"] }), caller("head")]) expect(await send("browser_snapshot", { by })).toBe(DECLINED);
    }
    expect(asks()).toEqual([]);
    guard.wrote("local", new Set(["other"]));
    // Another machine may call its own sessions what it likes.
    guard.wrote("devbox", new Set(["head"]));
    expect(await send("browser_snapshot", chief)).toBe(DECLINED);
    guard.wrote("local", new Set(["head"]));
    expect(guard.say().nos).toEqual([]);
    expect((await asked("allow", "browser_snapshot", chief)).came).toBe("runs");
  });

  it("is for that site and that machine, and answers all in the chat that wait for the same", async () => {
    const { send, asks, asked, guard, page } = setup();
    const waiting = [send("browser_snapshot", chief), send("browser_snapshot", { by: caller("head") })];
    await vi.waitFor(() => expect(asks()).toHaveLength(2));
    guard.answer(asks()[0]!.id, "deny");
    expect(await Promise.all(waiting)).toEqual([DECLINED, DECLINED]);
    expect((await asked("allow", "browser_snapshot", { ...chief, machine: "devbox" })).came).toBe("runs");
    guard.lost("devbox");
    page.url = "https://other.example/";
    expect((await asked("allow", "browser_snapshot", chief)).came).toBe("runs");
  });

  it("to a site is one to it with a sign-in too, and however its name is written", async () => {
    const { guard, send, asked } = setup();
    const open = (url: string, more: object = {}) => ({ tab: "browser:new", args: { url, ...more } });
    const signedIn = { cookies: [{ name: "a", value: "b", host: "mail.example" }] };
    expect((await asked("deny", "open_tab", open("https://mail.example/"))).came).toBe(DECLINED);
    for (const sent of [open("https://mail.example/", signedIn), open("https://mail.example./"), open("https://www.mail.example./", signedIn)]) expect(await send("open_tab", sent)).toBe(DECLINED);
    guard.wrote("local", new Set(["s1"]));
    // To the sign-in alone, the site may still be asked for.
    expect((await asked("deny", "open_tab", open("https://mail.example/", signedIn))).came).toBe(DECLINED);
    expect((await asked("allow", "open_tab", open("https://mail.example/"))).came).toBe("runs");
  });

  it("to what a crewd asked is one to main too", async () => {
    const { guard, send, asks } = setup();
    guard.refuse({ machine: "local", workspaceId: "w1", url: "https://mail.example/x", signsIn: false, kin: ["s1"] });
    expect(guard.say().nos).toEqual([{ machine: "local", chat: "s1", workspaceId: "w1", site: "mail.example", tab: null, why: "site", signsIn: false }]);
    expect(await send("browser_snapshot")).toBe(DECLINED);
    expect(asks()).toEqual([]);
  });
});

describe("a yes", () => {
  it("lasts two hours at most, however much it is used, and one for the page the person is in adds nothing to it", async () => {
    const { guard, asked, send, asks, state, noted, cleaned } = setup();
    guard.leases("local", [{ tab: TAB, holder: "S1", sessionId: "s1" }]);
    await asked("any", "browser_evaluate");
    const uses = LEAVE_MOST_MS / 60_000 / 20;
    for (let i = 1; i < uses; i++) {
      vi.advanceTimersByTime(20 * 60_000);
      expect(await send("browser_snapshot")).toBe("runs");
    }
    state.used = Date.now();
    expect((await asked("allow", "browser_evaluate")).ask.why).toBe("used");
    expect([...noted.keys()]).toEqual([TAB]);
    vi.advanceTimersByTime(20 * 60_000 + 1);
    // What ran by it goes as it ends, and the next call is asked about.
    expect(cleaned).toEqual([TAB]);
    void send("browser_snapshot");
    await vi.waitFor(() => expect(asks().map(({ why }) => why)).toEqual(["site"]));
  });

  it("is for its session, its machine, its workspace and its site", async () => {
    const { guard, send, page, asks } = setup();
    guard.allow({ machine: "local", sessionId: "s1", workspaceId: "w1", url: "https://mail.example/x", tab: null, any: false, signsIn: false });
    expect(await send("browser_snapshot")).toBe("runs");
    expect(await send("browser_snapshot", { by: caller("s2") })).toMatch(/in use by S1/);
    guard.lost("local");
    const others = [send("browser_snapshot", { by: caller("s2") }), send("browser_snapshot", { machine: "devbox" }), send("browser_snapshot", { workspace: "w2" }), send("browser_navigate", { args: { url: "https://bank.example/" } })];
    await vi.waitFor(() => expect(asks()).toHaveLength(4));
    guard.clear();
    expect(await Promise.all(others)).toEqual(others.map(() => NO_ANSWER));
    page.url = "https://mail.example.evil/";
    void send("browser_snapshot");
    await vi.waitFor(() => expect(asks().map(({ site }) => site)).toEqual(["mail.example.evil"]));
  });

  it("lasts half an hour from its last use", async () => {
    const { asked, send, asks } = setup();
    await asked("allow", "browser_snapshot");
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(LEAVE_MS - 1000);
      expect(await send("browser_snapshot")).toBe("runs");
    }
    vi.advanceTimersByTime(LEAVE_MS);
    void send("browser_snapshot");
    await vi.waitFor(() => expect(asks()).toHaveLength(1));
  });

  it("goes down to those it started, and never up nor across", async () => {
    const { asked, send, asks } = setup();
    await asked("allow", "browser_snapshot", { by: caller("lead") });
    expect(await send("browser_snapshot", { by: caller("lead") })).toBe("runs");
    const { guard } = setup();
    guard.allow({ machine: "local", sessionId: "lead", workspaceId: "w1", url: "https://mail.example/", tab: null, any: false, signsIn: false });
    const check = (sessionId: string, parents: string[]) =>
      guard.check("local", { callId: 1, tab: TAB, tool: "browser_snapshot", args: {}, caller: { sessionId, name: "x", parents, turnMs: 0 } }, "w1", () => false, () => {}, new AbortController().signal);
    expect(typeof (await check("helper", ["lead"]))).toBe("object");
    guard.leases("local", []);
    guard.lost("local");
    void check("top", []);
    await vi.waitFor(() => expect(guard.say().asks.map(({ sessionId }) => sessionId)).toEqual(["top"]));
    expect(asks()).toEqual([]);
  });

  it("for any site is for the web, and not for what is on the person's network when the agent is elsewhere", async () => {
    const { asked, send, asks, page } = setup();
    await asked("any", "browser_snapshot", { machine: "devbox" });
    const to = (url: string, machine = "devbox") => send("browser_navigate", { machine, args: { url } });
    page.url = "https://other.example/";
    expect(await to("https://bank.example/")).toBe("runs");
    // Its own machine's, by whatever name that has.
    for (const url of ["http://localhost:3000/", "http://0.0.0.0:3000/", "http://[::1]:3000/", "http://127.8.8.8:3000/", "http://devbox.localhost:3000/"]) expect(await to(url), url).toBe("runs");
    void to("http://192.168.1.1/");
    await vi.waitFor(() => expect(asks()).toMatchObject([{ site: "192.168.1.1", near: true }]));
  });

  it("for any site is not for a name that was found to lead to the person's network, at each step either", async () => {
    const { guard, asked, send, asks } = setup();
    await asked("any", "browser_snapshot", { machine: "devbox" });
    void send("browser_navigate", { machine: "devbox", args: { url: "https://nas.example/" } });
    await vi.waitFor(() => expect(asks()).toMatchObject([{ site: "nas.example", near: true }]));
    const { may } = (await guard.check("devbox", { callId: 1, tab: TAB, tool: "browser_wait_for", args: {}, caller: caller("s1") }, "w1", () => false, () => {}, new AbortController().signal)) as BrowserCall;
    const at = (host: string) => may!({ url: `https://${host}/`, origin: "null" });
    expect([at("nas.example"), at("bank.example")]).toEqual([false, true]);
  });

  it("covers the page as it is at each step", async () => {
    const { guard } = setup();
    guard.allow({ machine: "local", sessionId: "s1", workspaceId: "w1", url: "https://mail.example/", tab: null, any: false, signsIn: false });
    const passed = await guard.check("local", { callId: 1, tab: TAB, tool: "browser_wait_for", args: {}, caller: caller("s1") }, "w1", () => false, () => {}, new AbortController().signal);
    const { may } = passed as BrowserCall;
    const at = (url: string, origin = "null") => may!({ url, origin });
    expect([at("https://mail.example/b"), at("https://bank.example/")]).toEqual([true, false]);
    // A blank page is of whoever opened it, and nobody's when that is not known.
    expect([at("about:blank", "https://mail.example"), at("about:blank", "https://bank.example"), at("about:blank"), at("about:srcdoc")]).toEqual([true, false, false, false]);
    guard.revoke("local", "s1");
    expect(at("https://mail.example/b")).toBe(false);
  });
});

describe("a page the person is in", () => {
  it("is read without another word, and acted on only with their yes for it", async () => {
    const { asked, send, state } = setup();
    await asked("allow", "browser_snapshot");
    vi.advanceTimersByTime(1000);
    state.used = Date.now();
    expect(await send("browser_snapshot")).toBe("runs");
    const { ask, came } = await asked("allow", "browser_click");
    expect(ask).toMatchObject({ why: "used", tab: TAB });
    expect(came).toBe("runs");
    expect(await send("browser_type")).toBe("runs");
  });

  it("they took back is theirs until they hand it back or say yes again", async () => {
    const { guard, asked, send, told } = setup();
    await asked("allow", "browser_click");
    vi.advanceTimersByTime(1000);
    expect(guard.act(TAB, "take")).toBe(true);
    expect(await send("browser_click")).toBe(IN_CONTROL);
    for (const reading of ["browser_snapshot", "browser_screenshot", "browser_wait_for", "browser_console", "browser_network"]) expect(await send(reading)).toBe(IN_CONTROL);
    // Its crewd lets go of the tab and takes it again.
    guard.leases("local", [{ tab: TAB, holder: "S1", sessionId: "s1" }]);
    guard.leases("local", []);
    expect((await asked("deny", "browser_snapshot")).ask.why).toBe("used");
    vi.advanceTimersByTime(1000);
    guard.wrote("local", new Set(["s1"]));
    expect((await asked("allow", "browser_snapshot")).ask.why).toBe("used");
    expect(await send("browser_click")).toBe("runs");
    expect(told).toContain("local browser_tab_take_control");
  });
});

it("says whose machine an agent that has a page is of, but for what is on that one", async () => {
  const { guard, asked, noted } = setup();
  expect(guard.strangerTo(TAB, null)).toBeNull();
  await asked("allow", "browser_click");
  expect(guard.strangerTo(TAB, null)).toBeNull();
  guard.lost("local");
  await asked("allow", "browser_evaluate", { machine: "devbox" });
  const said = () => [null, "devbox", "sandbox"].map((reached) => guard.strangerTo(TAB, reached));
  expect(said()).toEqual(["devbox", null, "devbox"]);
  // It let go of it, and its script is there yet.
  const left = noted.get(TAB)!;
  guard.lost("devbox");
  noted.set(TAB, left);
  expect(said()).toEqual(["devbox", null, "devbox"]);
  noted.clear();
  expect(said()).toEqual([null, null, null]);
});

describe("a call that was let through", () => {
  it("stands only while the tab is still its session's, whatever it waited for", async () => {
    const { guard, asked, send, state } = setup();
    await asked("allow", "browser_evaluate");
    const stands = state.stands!;
    expect(stands()).toBeNull();
    guard.act(TAB, "take");
    expect(stands()).toBe(IN_CONTROL);
    guard.act(TAB, "back");
    expect(stands()).toBeNull();
    guard.leases("local", [{ tab: TAB, holder: "S1", sessionId: "s1" }]);
    guard.leases("local", []);
    expect(stands()).toBe(STOPPED);
    // Another has it now.
    await asked("allow", "browser_click", { by: caller("s2") });
    expect(stands()).toMatch(/in use by S2/);
    guard.lost("local");
    expect(await send("browser_click")).toBe("runs");
    guard.act(TAB, "stop");
    expect(state.stands!()).toBe(BARRED);
  });

  it("is of the turn it came in, however long it waits", async () => {
    const { guard, asked, send, state } = setup();
    await asked("allow", "browser_click", { by: caller("s1", { turnMs: 10 }) });
    const { stands } = state;
    vi.advanceTimersByTime(100);
    guard.act(TAB, "stop");
    vi.advanceTimersByTime(60_000);
    expect(stands!()).toBe(BARRED);
    expect(await send("browser_click", { by: caller("s1", { turnMs: 61_000 }) })).toBe(BARRED);
  });

  it("to close a tab does not once the person uses it", async () => {
    const { send, state } = setup();
    expect(await send("close_tab", { own: true })).toBe("runs");
    expect(state.stands!()).toBeNull();
    state.used = Date.now();
    expect(state.stands!()).toMatch(/is the user's tab/);
  });
});

describe("Stop", () => {
  it("ends all of a session's leave, and those with it, until its next turn", async () => {
    const { guard, asked, send, asks, cleaned, told } = setup();
    await asked("any", "browser_click", { by: caller("s1", { parents: ["lead"] }) });
    guard.act(TAB, "stop");
    expect(cleaned).toEqual([TAB]);
    expect(told).toEqual(["local browser_tab_stop"]);
    vi.advanceTimersByTime(5000);
    const turnMs = 9000;
    for (const by of [caller("s1", { parents: ["lead"], turnMs }), caller("lead", { turnMs }), caller("other", { parents: ["lead"], turnMs })]) expect(await send("browser_snapshot", { by })).toBe(BARRED);
    expect(asks()).toEqual([]);
    // In its next turn it is asked about anew.
    expect((await asked("allow", "browser_snapshot", { by: caller("s1", { parents: ["lead"], turnMs: 1000 }) })).came).toBe("runs");
    // And that yes is over the stop for as long as the turn goes on.
    vi.advanceTimersByTime(60_000);
    expect(await send("browser_snapshot", { by: caller("s1", { parents: ["lead"], turnMs: 61_000 }) })).toBe("runs");
  });

  it("lasts a while for a crewd that says nothing of turns, and leaves no leave after", async () => {
    const { guard, asked, send, asks } = setup();
    guard.leases("devbox", [{ tab: TAB, holder: "Old", sessionId: "s7" }]);
    const old = { by: null, machine: "devbox" };
    await asked("allow", "browser_click", old);
    guard.act(TAB, "stop");
    guard.leases("devbox", []);
    guard.leases("devbox", [{ tab: TAB, holder: "Old", sessionId: "s7" }]);
    vi.advanceTimersByTime(STOP_MS - 1);
    expect(await send("browser_snapshot", old)).toBe(BARRED);
    vi.advanceTimersByTime(1);
    void send("browser_snapshot", old);
    await vi.waitFor(() => expect(asks()).toHaveLength(1));
  });

  it("is what taking its leave back is, and lets go a call that waits on the person", async () => {
    const { guard, asked, send, asks, told } = setup();
    await asked("allow", "browser_click");
    const waiting = send("browser_navigate", { args: { url: "https://bank.example/" } });
    await vi.waitFor(() => expect(asks()).toHaveLength(1));
    guard.revoke("local", "s1");
    expect(await waiting).toBe(BARRED);
    expect(guard.say()).toMatchObject({ holds: [], asks: [], leaves: [] });
    expect(told).toEqual(["local browser_grant_revoke", "local browser_tab_stop"]);
  });
});

describe("turning it off", () => {
  it("leaves nothing the person let agents do, and nothing of theirs in a page", async () => {
    const { guard, send, asked, asks, page, state, cleaned, ended } = setup();
    await asked("any", "browser_evaluate");
    guard.expect("local", "https://came.example/");
    const stands = state.stands!;
    expect(stands()).toBeNull();
    page.url = "https://other.example/";
    const waits = send("open_tab", { by: caller("s2"), tab: "browser:b", args: { url: "https://other.example/" } });
    await vi.waitFor(() => expect(asks()).toHaveLength(1));
    guard.shut();
    expect(await waits).toBe(NO_ANSWER);
    expect(stands()).toBe(STOPPED);
    expect(ended).toEqual([TAB]);
    expect(cleaned).toEqual(["windows", TAB]);
    expect(guard.say()).toMatchObject({ holds: [], asks: [], leaves: [] });
    // On again, each is asked as at the start.
    page.url = "https://mail.example/inbox";
    const again = send("browser_snapshot");
    await vi.waitFor(() => expect(asks()).toHaveLength(1));
    expect(await send("open_tab", { by: null, tab: "browser:c", args: { url: "https://came.example/" } })).toBe(NOBODY);
    guard.shut();
    expect(await again).toBe(NO_ANSWER);
  });
});

describe("a page that brings a sign-in", () => {
  const open = { tab: "browser:new", args: { url: "https://mail.example/in", cookies: [{ name: "sid" }] } };
  it("needs a yes that said so, once", async () => {
    const { guard, asked } = setup();
    guard.allow({ machine: "local", sessionId: "s1", workspaceId: "w1", url: "https://mail.example/", tab: null, any: true, signsIn: false });
    const { ask, came } = await asked("allow", "open_tab", open);
    expect([ask.signsIn, came]).toEqual([true, "runs"]);
    expect((await asked("deny", "open_tab", { ...open, tab: "browser:newer" })).ask.signsIn).toBe(true);
  });

  it("comes without a session only as the person asked for it, once and for that site", async () => {
    const { guard, send } = setup();
    guard.expect("local", "https://mail.example/in");
    expect(await send("open_tab", { ...open, by: null, args: { url: "https://bank.example/" } })).toBe(NOBODY);
    expect(await send("open_tab", { ...open, by: null, machine: "devbox" })).toBe(NOBODY);
    expect(await send("browser_snapshot", { by: null })).toBe(NOBODY);
    expect(await send("open_tab", { ...open, by: null })).toBe("runs");
    expect(await send("open_tab", { ...open, by: null })).toBe(NOBODY);
  });
});

it("opens the address that was looked at, whatever else the call says, with its cookies for there", async () => {
  const { guard } = setup();
  guard.allow({ machine: "devbox", sessionId: "s1", workspaceId: "w1", url: "http://localhost:3000/", tab: null, any: false, signsIn: true });
  const cookies = [{ host: "localhost", name: "sid" }, { host: "mail.example", name: "sid" }];
  const call = { callId: 1, tab: "browser:new", tool: "open_tab", args: { url: "http://127.0.0.1:3000/in", cookies }, page: { context: "w1", url: "https://bank.example/", title: "" }, caller: caller("s1") };
  const passed = (await guard.check("devbox", call, "w1", () => false, () => {}, new AbortController().signal)) as BrowserCall;
  expect(passed.page!.url).toBe("http://127.0.0.1:3000/in");
  expect(passed.args).toEqual({ url: "http://devbox.localhost:3000/in", cookies: [{ host: "devbox.localhost", name: "sid" }, cookies[1]] });
});

it("closes only what the session opened, and not once the person uses it", async () => {
  const { send, state } = setup();
  expect(await send("close_tab")).toMatch(/is the user's tab/);
  expect(await send("close_tab", { own: true })).toBe("runs");
  state.used = Date.now();
  expect(await send("close_tab", { own: true })).toMatch(/is the user's tab/);
});

describe("a page that is blank", () => {
  it("is of the site it came from, and asked for as that", async () => {
    const { asked, send, page } = setup();
    Object.assign(page, { url: "about:blank", origin: "https://mail.example" });
    const { ask, came } = await asked("allow", "browser_evaluate");
    expect([ask.site, ask.url, came]).toEqual(["mail.example", "https://mail.example", "runs"]);
    page.origin = "null";
    for (const tool of ["browser_evaluate", "browser_snapshot", "browser_click"]) expect(await send(tool)).toBe(NO_SITE);
    // It may always go somewhere it has leave for.
    expect(await send("browser_navigate", { args: { url: "https://mail.example/" } })).toBe("runs");
  });
});

describe("a page an agent has that goes elsewhere", () => {
  it("waits for the yes that going there needs, once for all that go at once", async () => {
    const { guard, asked, asks, page } = setup();
    await asked("allow", "browser_click");
    expect(guard.goes(TAB, "https://mail.example/next")).toBe(true);
    const onAsk = vi.fn();
    const going = [guard.goes(TAB, "https://bank.example/a", onAsk), guard.goes(TAB, "https://bank.example/b")];
    expect(onAsk, "where it is may have to be looked up first").not.toHaveBeenCalled();
    await vi.waitFor(() => expect(asks()).toMatchObject([{ site: "bank.example", why: "site" }]));
    expect(onAsk).toHaveBeenCalledOnce();
    guard.answer(asks()[0]!.id, "allow");
    expect(await Promise.all(going)).toEqual([true, true]);
    page.url = "https://bank.example/a";
    expect(guard.goes(TAB, "https://bank.example/c")).toBe(true);
  });

  it("does not go on a no, nor once the person has the page, and their own asks nobody", async () => {
    const { guard, asked, asks } = setup();
    expect(guard.goes(TAB, "https://bank.example/")).toBe(true);
    await asked("allow", "browser_snapshot");
    expect(guard.goes(TAB, "https://bank.example/"), "it only reads").toBe(true);
    vi.advanceTimersByTime(1000);
    await asked("allow", "browser_navigate", { args: { url: "https://other.example/" } });
    const refused = guard.goes(TAB, "https://bank.example/");
    await vi.waitFor(() => expect(asks()).toHaveLength(1));
    guard.answer(asks()[0]!.id, "deny");
    expect(await refused).toBe(false);
    const taken = guard.goes(TAB, "https://shop.example/");
    await vi.waitFor(() => expect(asks()).toHaveLength(1));
    guard.act(TAB, "take");
    expect(await taken).toBe(false);
    expect(asks()).toEqual([]);
    expect(guard.goes(TAB, "https://shop.example/")).toBe(true);
  });
});

describe("a script an agent left", () => {
  it("ends with the leave it ran by, to the moment, and by whatever way that ends", async () => {
    for (const how of ["time", "gone"] as const) {
      const { guard, asked, send, cleaned } = setup();
      guard.leases("local", [{ tab: TAB, holder: "S1", sessionId: "s1" }]);
      await asked("allow", "browser_evaluate");
      vi.advanceTimersByTime(LEAVE_MS - 1000);
      expect(await send("browser_snapshot")).toBe("runs");
      vi.advanceTimersByTime(LEAVE_MS - 1000);
      expect(cleaned).toEqual([]);
      if (how === "time") vi.advanceTimersByTime(1010);
      else guard.forgetLeave("local", "s1");
      expect(cleaned, how).toEqual([TAB]);
    }
  });

  it("ends when the agent lets go of the page, at the end of its turn or before, and with its machine", async () => {
    for (const how of ["leases", "quiet", "lost"] as const) {
      const { guard, asked, send, cleaned } = setup();
      if (how === "leases") guard.leases("local", [{ tab: TAB, holder: "S1", sessionId: "s1" }]);
      await asked("allow", "browser_evaluate");
      expect(await send("browser_snapshot")).toBe("runs");
      expect(cleaned).toEqual([]);
      if (how === "leases") guard.leases("local", []);
      else if (how === "lost") guard.lost("local");
      else vi.advanceTimersByTime(QUIET_MS + 1000);
      expect(cleaned, how).toEqual([TAB]);
    }
  });

  it("is ended too when it got into the page that came up as the agent let go", async () => {
    const { guard, asked, cleaned, noted } = setup();
    await asked("allow", "browser_evaluate");
    const call = { callId: 1, tab: TAB, tool: "browser_evaluate", args: {}, caller: caller("s1") } as BrowserCall;
    guard.ended("local", call);
    expect(cleaned, "the page is still the agent's").toEqual([]);
    guard.lost("local");
    guard.ended("local", call);
    expect([cleaned, noted.size]).toEqual([[TAB, TAB], 0]);
  });

  it("takes the page nowhere while the person leaves it there", async () => {
    const { guard, asked, noted } = setup();
    await asked("allow", "browser_evaluate");
    expect(guard.strays(TAB, "https://bank.example/")).toBe(false);
    const left = noted.get(TAB)!;
    guard.lost("local");
    // "Not now".
    noted.set(TAB, left);
    expect([guard.strays(TAB, "https://bank.example/"), guard.strays(TAB, "https://mail.example/2")]).toEqual([true, false]);
  });
});
