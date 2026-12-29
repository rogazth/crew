import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentTools, BrowserCall } from "./agent-tools";
import { leaseFeed, linkBrowserHost, onLocalClock } from "./host-link";

describe("host link", () => {
  it("drops a lease list older than one it already acted on", () => {
    const heard: string[][] = [];
    const feed = leaseFeed((leases) => heard.push(leases.map(({ tab }) => tab)));
    feed({ seq: 5, leases: [{ tab: "browser:a" }, { tab: "browser:b" }] });
    // The register reply, built before that change, arrives after it.
    feed({ seq: 4, leases: [{ tab: "browser:a" }] });
    feed({ seq: 5, leases: [{ tab: "browser:a" }, { tab: "browser:b" }] });
    feed({ seq: 6, leases: [] });
    feed({ leases: "junk" });
    expect(heard).toEqual([["browser:a", "browser:b"], ["browser:a", "browser:b"], []]);
  });

  it("hands on nothing of the agents' own browser", () => {
    const heard: unknown[] = [];
    const feed = leaseFeed((leases) => heard.push(leases));
    feed({ seq: 1, leases: [{ tab: "browser:a", holder: "Ada" }, { tab: "agent:b", holder: "Ada" }, { tab: 3 }] });
    expect(heard).toEqual([[{ tab: "browser:a", holder: "Ada" }]]);
  });

  it("counts a call's budget from when it got here, not by the sending machine's clock", () => {
    const sent = { callId: 1, tab: "browser:a", tool: "browser_click", args: {}, deadline: 5_000, timeoutMs: 35_000 };
    expect(onLocalClock(sent, 1_000_000).deadline).toBe(1_035_000);
    // A crewd from before the budget was sent keeps its deadline.
    const { timeoutMs: _, ...old } = sent;
    expect(onLocalClock(old, 1_000_000).deadline).toBe(5_000);
  });
});

describe("a host link that goes down", () => {
  class FakeSocket {
    static OPEN = 1;
    static instances: FakeSocket[] = [];
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((message: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    sent: string[] = [];
    url: string;
    constructor(url: string) {
      this.url = url;
      FakeSocket.instances.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    FakeSocket.instances = [];
  });

  async function registered(heard: string[][], more: Partial<Parameters<typeof linkBrowserHost>[0]> = {}) {
    vi.stubGlobal("WebSocket", FakeSocket);
    const link = linkBrowserHost({
      info: () => ({ url: "ws://127.0.0.1:1", token: "t" }),
      tools: { run: vi.fn(), cancel: vi.fn() } as unknown as AgentTools,
      hello: { name: "Mac", acks: true, guards: true },
      onLeases: (leases) => heard.push(leases.map(({ tab }) => tab)),
      backoff: () => 60_000,
      ...more,
    });
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    const ws = FakeSocket.instances[0]!;
    ws.readyState = FakeSocket.OPEN;
    ws.onopen?.();
    const register = ws.sent
      .map((raw) => JSON.parse(raw) as { id?: number; method?: string })
      .find((message) => message.method === "browser_host_register");
    ws.onmessage?.({ data: JSON.stringify({ id: register?.id, ok: true, result: { seq: 1, leases: [{ tab: "browser:a" }] } }) });
    expect(link.ready()).toBe(true);
    return { link, ws };
  }

  it("lets go of the leases it held when its crewd drops, so their calls stop", async () => {
    const heard: string[][] = [];
    const { link, ws } = await registered(heard);
    ws.close();
    expect(heard).toEqual([["browser:a"], []]);
    link.stop();
  });

  it("lets go of them when it is paused or stopped too", async () => {
    const heard: string[][] = [];
    const { link } = await registered(heard);
    link.pause();
    expect(heard.at(-1)).toEqual([]);
    link.stop();
  });

  it("says when a call waits on the person, starts its time after, and never believes a crewd on what it may do", async () => {
    const ran: BrowserCall[] = [];
    let answer = (_: string) => {};
    const { link, ws } = await registered([], {
      tools: { run: async (call: BrowserCall) => (ran.push(call), []), cancel: vi.fn() } as unknown as AgentTools,
      gate: async (call, asking, signal) => {
        asking(true);
        const said = await new Promise<string>((resolve) => ((answer = resolve), signal.addEventListener("abort", () => resolve("taken back"))));
        asking(false);
        return said === "yes" ? call : said;
      },
    });
    const say = (event: string, payload: object) => ws.onmessage?.({ data: JSON.stringify({ event, payload }) });
    const said = (method: string) => ws.sent.map((raw) => JSON.parse(raw) as { method?: string; params: Record<string, unknown> }).filter((message) => message.method === method).map(({ params }) => params);
    say("browser-call", { callId: 1, tab: "browser:a", tool: "browser_snapshot", args: {}, timeoutMs: 1000, may: "all", stands: "yes" });
    await vi.waitFor(() => expect(said("browser_ack")).toEqual([{ callId: 1 }, { callId: 1, asking: true }]));
    await new Promise((resolve) => setTimeout(resolve, 30));
    const now = Date.now();
    answer("yes");
    await vi.waitFor(() => expect(ran).toHaveLength(1));
    expect(ran[0]!.deadline).toBeGreaterThanOrEqual(now + 1000);
    expect(ran[0]).not.toHaveProperty("may");
    expect(ran[0]).not.toHaveProperty("stands");
    expect(said("browser_ack").at(-1)).toEqual({ callId: 1, asking: false });

    say("browser-call", { callId: 2, tab: "browser:a", tool: "browser_snapshot", args: {}, timeoutMs: 1000 });
    await vi.waitFor(() => expect(said("browser_ack")).toHaveLength(5));
    say("browser-call-cancel", { callId: 2 });
    await vi.waitFor(() => expect(said("browser_result").at(-1)).toEqual({ callId: 2, ok: false, error: "taken back", refused: true }));
    expect(ran).toHaveLength(1);
    link.stop();
  });

  it("takes no second call by the number of one that is not over, and takes back all there are when it goes", async () => {
    const signals: AbortSignal[] = [];
    const { link, ws } = await registered([], {
      gate: (_call, _asking, signal) => (signals.push(signal), new Promise(() => {})),
    });
    const say = (callId: number) => ws.onmessage?.({ data: JSON.stringify({ event: "browser-call", payload: { callId, tab: "browser:a", tool: "browser_snapshot", args: {} } }) });
    say(1);
    say(1);
    say(2);
    await vi.waitFor(() => expect(signals.length).toBeGreaterThan(1));
    expect(signals).toHaveLength(2);
    ws.close();
    expect(signals.every(({ aborted }) => aborted)).toBe(true);
    link.stop();
  });
});
