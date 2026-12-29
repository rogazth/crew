import { describe, expect, it, vi } from "vitest";
import { CANCELLED, createAgentTools, STOPPED, type BrowserCall, type Driver, type Page, UNSAVED } from "./agent-tools";
import { MOVED } from "./document";

type Sent = { method: string; params?: Record<string, unknown> };

/** The document's own global object, as a handle. */
const SELF = "self";

/** A page that answers CDP from a table and records what it was sent. */
function fakePage(id: number, answers: Record<string, (params?: Record<string, unknown>) => unknown> = {}) {
  const sent: Sent[] = [];
  const page: Page & { sent: Sent[] } = {
    id,
    sent,
    async send<T>(method: string, params?: Record<string, unknown>) {
      // Which document is there is asked at every step, and is no part of what a test looks at.
      if (method === "Page.getFrameTree" && !answers[method]) return { frameTree: { frame: { id: "f", loaderId: page.at().url, url: page.at().url } } } as T;
      if (method === "Runtime.evaluate" && params?.expression === "this") return { result: { type: "object", objectId: SELF } } as T;
      if (method === "Runtime.callFunctionOn" && /Object\.defineProperty\(this, "crew-|requestAnimationFrame/.test(String(params?.functionDeclaration))) return { result: {} } as T;
      if (method === "DOM.resolveNode" && !answers[method]) return { object: { objectId: `node-${String(params?.backendNodeId)}` } } as T;
      sent.push(params === undefined ? { method } : { method, params });
      // What runs in the page runs on its global object, but for a script of the agent's.
      const onPage = method === "Runtime.callFunctionOn" && params?.objectId === SELF;
      const answer = onPage ? answers["Runtime.evaluate"] : answers[method];
      return (answer ? await answer(onPage ? { ...params, expression: params?.functionDeclaration } : params) : { result: {} }) as T;
    },
    capture: async () => null,
    covered: async (_may, _full, take) => ({ data: await take(), sites: [], count: 0 }),
    at: () => ({ url: page.url(), origin: "null" }),
    url: () => "http://localhost:5173/",
    title: () => "App",
    loadURL: async () => {},
    back: () => true,
    forward: () => true,
    reload: () => {},
    waitForLoad: async () => {},
    navigates: async () => false,
    consoleLog: () => [],
    networkLog: () => [],
  };
  return page;
}

const TREE = {
  nodes: [
    { nodeId: "1", ignored: false, role: { value: "RootWebArea" }, name: { value: "App" }, childIds: ["2", "3"] },
    { nodeId: "2", parentId: "1", ignored: false, role: { value: "button" }, name: { value: "Go" }, backendDOMNodeId: 20 },
    { nodeId: "3", parentId: "1", ignored: false, role: { value: "combobox" }, name: { value: "Size" }, backendDOMNodeId: 30 },
  ],
};

const BOX = { model: { content: [10, 10, 30, 10, 30, 20, 10, 20] } };

function setup(pages: Record<string, Page>, strip: Set<string> = new Set(Object.keys(pages)), more: Partial<Driver> = {}) {
  let now = 1_000_000;
  const driver: Driver = {
    page: async (tab) => {
      const page = pages[tab];
      if (!page) throw new Error(`no ${tab}`);
      return page;
    },
    open: async (tab) => pages[tab]!,
    close: async (tab) => (strip.delete(tab) ? "closed" : "gone"),
    isMac: true,
    now: () => now,
    ...more,
  };
  const tools = createAgentTools(driver);
  let callId = 0;
  const call = (tab: string, tool: string, args: Record<string, unknown> = {}) =>
    tools.run({ callId: ++callId, tab, tool, args } satisfies BrowserCall);
  return { tools, call, advance: (ms: number) => (now += ms), now: () => now };
}

const textOf = (content: { type: string; text?: string }[]) => content.map((block) => block.text ?? "").join("\n");

describe("agent tools", () => {
  it("runs one call at a time per tab, and tabs side by side", async () => {
    const log: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = fakePage(1, {
      "Accessibility.getFullAXTree": async () => {
        log.push("a:snapshot:start");
        await gate;
        log.push("a:snapshot:end");
        return TREE;
      },
      "Runtime.evaluate": () => {
        log.push("a:evaluate");
        return { result: { type: "number", value: 2 } };
      },
    });
    const other = fakePage(2, {
      "Runtime.evaluate": () => {
        log.push("b:evaluate");
        return { result: { type: "number", value: 3 } };
      },
    });
    const { call } = setup({ a: slow, b: other });
    const first = call("a", "browser_snapshot");
    const second = call("a", "browser_evaluate", { expression: "1+1" });
    const elsewhere = call("b", "browser_evaluate", { expression: "1+2" });
    await elsewhere;
    // b ran while a's snapshot was still waiting; a's second call has not started.
    expect([...log].sort()).toEqual(["a:snapshot:start", "b:evaluate"]);
    release();
    await Promise.all([first, second]);
    expect(log.slice(2)).toEqual(["a:snapshot:end", "a:evaluate"]);
  });

  it("asks again right before it runs and at each step, with nothing waited for in between", async () => {
    const page = fakePage(1, { "Accessibility.getFullAXTree": () => TREE, "DOM.getBoxModel": () => BOX });
    const state = { why: null as string | null, looked: () => {} };
    const { tools, call } = setup({ a: page }, undefined, { before: () => new Promise<void>((resolve) => (state.looked = resolve)) });
    const run = (tool: string, args: Record<string, unknown>) => tools.run({ callId: 90, tab: "a", tool, args, stands: () => state.why });
    const looked = () => vi.waitFor(() => (state.looked(), expect(page.sent.length).toBeGreaterThan(0)));
    // The person took the tab while the clipboard was looked at, and nobody told the call.
    const late = run("browser_evaluate", { expression: "plant()" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    state.why = "The user has control";
    state.looked();
    await expect(late).rejects.toThrow("The user has control");
    expect(page.sent).toEqual([]);
    state.why = null;
    // And while it was in the middle of one.
    const reading = call("a", "browser_snapshot");
    await looked();
    const uid = /uid=(\S+) button/.exec(textOf(await reading))![1]!;
    page.sent.length = 0;
    const { send } = page;
    page.send = async (method, params) => {
      if (method === "Input.dispatchMouseEvent" && params?.type === "mousePressed") state.why = "The user has control";
      return send.call(page, method, params) as never;
    };
    const click = run("browser_click", { uid });
    click.catch(() => {});
    await looked();
    await expect(click).rejects.toThrow("The user has control");
    expect(page.sent.map(({ params }) => params?.type).filter(Boolean)).not.toContain("mouseReleased");
  });

  it("ends a call that is stopped or taken back while the clipboard is looked at, or in the line behind it", async () => {
    const page = fakePage(1);
    const { tools } = setup({ a: page }, undefined, { before: () => new Promise(() => {}) });
    const calls = [1, 2, 3].map((callId) => tools.run({ callId, tab: "a", tool: "browser_evaluate", args: { expression: "1" } }));
    const ended = Promise.allSettled(calls);
    tools.cancel(1);
    tools.stopTab("a");
    expect((await ended).map((one) => one.status === "rejected" && (one.reason as Error).message)).toEqual([CANCELLED, STOPPED, STOPPED]);
    expect(page.sent).toEqual([]);
  });

  it("goes nowhere but the web, whatever a machine asks for", async () => {
    const page = fakePage(1, {});
    const went: string[] = [];
    page.loadURL = async (url) => void went.push(url);
    const { call } = setup({ a: page });
    for (const url of ["file:///etc/passwd", "crew-file://x/a.html", "chrome://settings", "javascript:1", " file:///etc/passwd"])
      await expect(call("a", "browser_navigate", { url })).rejects.toThrow("Only http(s) pages");
    expect(went).toEqual([]);
  });

  it("a failed call does not stall the tab's queue", async () => {
    const page = fakePage(1, { "Runtime.evaluate": () => ({ result: { type: "number", value: 1 } }) });
    const { call } = setup({ a: page });
    await expect(call("a", "browser_click", { uid: "9_9" })).rejects.toThrow(/no uid 9_9/);
    await expect(call("a", "browser_evaluate", { expression: "1" })).resolves.toEqual([{ type: "text", text: "1" }]);
  });

  it("clicks the middle of the element a uid names", async () => {
    const page = fakePage(1, { "Accessibility.getFullAXTree": () => TREE, "DOM.getBoxModel": () => BOX });
    const { call } = setup({ a: page });
    const snap = textOf(await call("a", "browser_snapshot"));
    const uid = /uid=(\S+) button/.exec(snap)?.[1];
    expect(uid).toBeDefined();
    const out = textOf(await call("a", "browser_click", { uid }));
    expect(out).toMatch(/^Clicked button "Go"\. Now at/);
    const presses = page.sent.filter((s) => s.method === "Input.dispatchMouseEvent").map((s) => s.params);
    expect(presses).toEqual([
      { type: "mouseMoved", x: 20, y: 15 },
      { type: "mousePressed", x: 20, y: 15, button: "left", clickCount: 1 },
      { type: "mouseReleased", x: 20, y: 15, button: "left", clickCount: 1 },
    ]);
    expect(page.sent.find((s) => s.method === "DOM.scrollIntoViewIfNeeded")?.params).toEqual({ objectId: "node-20" });
  });

  it("warns the window before a click can take the keyboard", async () => {
    const page = fakePage(1, { "Accessibility.getFullAXTree": () => TREE, "DOM.getBoxModel": () => BOX });
    page.aim = (at, press) => page.sent.push({ method: "aim", params: { at, press } });
    const { call } = setup({ a: page });
    const uid = /uid=(\S+) button/.exec(textOf(await call("a", "browser_snapshot")))?.[1];
    await call("a", "browser_click", { uid });
    const order = page.sent.map((s) => s.method).filter((m) => m === "aim" || m === "Input.dispatchMouseEvent");
    expect(order).toEqual(["aim", "Input.dispatchMouseEvent", "Input.dispatchMouseEvent", "Input.dispatchMouseEvent"]);
  });

  it("an element keeps its uid while its page lives, and loses it with a revived guest or another document", async () => {
    let loaderId = "one";
    const answers = {
      "Accessibility.getFullAXTree": () => TREE,
      "DOM.getBoxModel": () => BOX,
      "Page.getFrameTree": () => ({ frameTree: { frame: { id: "f", loaderId, url: "http://localhost:5173/" } } }),
    };
    const pages: Record<string, Page> = { a: fakePage(1, answers) };
    const { call } = setup(pages);
    const button = async () => /uid=(\S+) button/.exec(textOf(await call("a", "browser_snapshot")))?.[1];
    const uid = await button();
    expect(await button()).toBe(uid);
    expect(textOf(await call("a", "browser_click", { uid }))).toMatch(/^Clicked button "Go"/);
    // The next document may number another element the same.
    loaderId = "two";
    await expect(call("a", "browser_click", { uid })).rejects.toThrow('button "Go" was on the page before this one. Take a new snapshot.');
    const next = await button();
    expect(next).not.toBe(uid);
    pages.a = fakePage(2, answers);
    await expect(call("a", "browser_click", { uid: next })).rejects.toThrow("Take a new snapshot");
  });

  it("waits for text to come or to go, however the page draws it", async () => {
    let body: string | null = "SIGNED\n  IN";
    const { call, advance } = setup({ a: fakePage(1, { "Runtime.evaluate": () => ({ result: { type: "string", value: body } }) }) });
    expect(textOf(await call("a", "browser_wait_for", { text: "Signed in" }))).toBe('"Signed in" is on the page.');
    const failed = expect(call("a", "browser_wait_for", { text: "signed in", gone: true, timeout_s: 1 })).rejects.toThrow(
      '"signed in" did not go away within 1 s.',
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    advance(2_000);
    await failed;
    // Between two documents there is nothing to read, and that is not the text gone.
    body = null;
    const gone = call("a", "browser_wait_for", { text: "signed in", gone: true });
    setTimeout(() => (body = "Bye"), 300);
    expect(textOf(await gone)).toBe('"signed in" is no longer on the page.');
  });

  it("drives the page whatever the person did, telling the window before each input", async () => {
    let shielded = 0;
    const page = Object.assign(
      fakePage(7, { "Accessibility.getFullAXTree": () => TREE, "DOM.getBoxModel": () => BOX }),
      { aim: () => void (shielded += 1) },
    );
    const { call } = setup({ a: page });
    const uid = /uid=(\S+) button/.exec(textOf(await call("a", "browser_snapshot")))?.[1];
    await expect(call("a", "browser_click", { uid })).resolves.toBeDefined();
    await expect(call("a", "browser_hover", { uid })).resolves.toBeDefined();
    expect(shielded).toBe(2);
    expect(page.sent.filter((s) => s.method === "Input.dispatchMouseEvent")).toHaveLength(4);
  });

  it("closes a tab through the window, and says when it was already gone", async () => {
    const page = fakePage(1, { "Accessibility.getFullAXTree": () => TREE });
    const strip = new Set(["a"]);
    const { call } = setup({ a: page }, strip);
    await call("a", "browser_snapshot");
    expect(textOf(await call("a", "close_tab"))).toBe("Closed a.");
    expect(strip.has("a")).toBe(false);
    expect(textOf(await call("a", "close_tab"))).toBe("a was already closed.");
    // Its uids went with it.
    await expect(call("a", "browser_click", { uid: "1_0" })).rejects.toThrow();
  });

  it("opens a handed-over page only once its cookies are in, and opens it even when they fail", async () => {
    const log: string[] = [];
    const page = fakePage(1);
    const make = (fail: boolean) =>
      createAgentTools({
        page: async () => page,
        open: async (tab) => {
          log.push(`open ${tab}`);
          return page;
        },
        close: async () => "gone",
        importCookies: async (url, cookies) => {
          log.push(`cookies ${url} ${(cookies as unknown[]).length}`);
          if (fail) throw new Error("no jar");
          return { kept: false };
        },
        isMac: true,
        now: () => 0,
      });
    const cookie = { host: ".example.com", name: "sid", value: "1", path: "/", secure: true, httpOnly: true, sameSite: "lax" };
    await make(false).run({ callId: 1, tab: "browser:a", tool: "open_tab", args: { url: "https://example.com/", cookies: [cookie] } });
    expect(log).toEqual(["cookies https://example.com/ 1", "open browser:a"]);
    log.length = 0;
    await expect(
      make(true).run({ callId: 2, tab: "browser:b", tool: "open_tab", args: { url: "https://example.com/", cookies: [cookie] } }),
    ).resolves.toBeDefined();
    expect(log).toEqual(["cookies https://example.com/ 1", "open browser:b"]);
    log.length = 0;
    // Without cookies nothing is imported.
    await make(false).run({ callId: 3, tab: "browser:c", tool: "open_tab", args: { url: "https://example.com/" } });
    expect(log).toEqual(["open browser:c"]);
  });

  it("never mounts a tab to close it", async () => {
    const opened: string[] = [];
    const closing = createAgentTools({
      page: async (tab) => {
        opened.push(tab);
        throw new Error("mounted");
      },
      open: async () => {
        throw new Error("opened");
      },
      close: async () => "closed",
      isMac: true,
      now: () => 0,
    });
    await expect(closing.run({ callId: 1, tab: "cold", tool: "close_tab", args: {} })).resolves.toBeDefined();
    expect(opened).toEqual([]);
  });

  it("fills a select by choosing its option, and says which ones there are when it misses", async () => {
    let wanted = "";
    const page = fakePage(1, {
      "Accessibility.getFullAXTree": () => TREE,
      "DOM.resolveNode": () => ({ object: { objectId: "obj-1" } }),
      "Runtime.callFunctionOn": (params) => {
        wanted = String((params?.arguments as { value: string }[] | undefined)?.[0]?.value ?? "");
        return { result: { value: wanted === "L" ? { chose: "L" } : { missing: ["S", "L"] } } };
      },
    });
    const { call } = setup({ a: page });
    const uid = /uid=(\S+) combobox/.exec(textOf(await call("a", "browser_snapshot")))?.[1];
    expect(textOf(await call("a", "browser_fill", { uid, value: "L" }))).toBe('Chose "L" in combobox "Size".');
    await expect(call("a", "browser_fill", { uid, value: "XL" })).rejects.toThrow('has no option "XL". It has: S, L.');
    // Nothing was typed into a select.
    expect(page.sent.some((s) => s.method === "Input.insertText")).toBe(false);
  });

  it("fills a text field by focusing it and writing over what is there, in the page", async () => {
    let calls = 0;
    const page = fakePage(1, {
      "Accessibility.getFullAXTree": () => TREE,
      "DOM.resolveNode": () => ({ object: { objectId: "obj-1" } }),
      // Not a select; then the field reads back what was written, or not.
      "Runtime.callFunctionOn": () => ({ result: { value: ++calls === 2 ? "hello" : calls === 4 ? "12" : null } }),
    });
    const { call } = setup({ a: page });
    const uid = /uid=(\S+) button/.exec(textOf(await call("a", "browser_snapshot")))?.[1];
    expect(textOf(await call("a", "browser_fill", { uid, value: "hello" }))).toBe('Filled button "Go" with "hello".');
    const methods = page.sent.map((s) => s.method);
    expect(methods.slice(methods.indexOf("DOM.focus"))).toEqual(["DOM.focus", "Runtime.callFunctionOn"]);
    // A field that will not take the value says so.
    await expect(call("a", "browser_fill", { uid, value: "abc" })).rejects.toThrow('button "Go" kept "12"');
  });

  it("plays keys inside the page, never through the window's keyboard", async () => {
    const page = fakePage(1, { "Runtime.evaluate": () => ({ result: { value: "submitted the form" } }) });
    const { call } = setup({ a: page });
    expect(textOf(await call("a", "browser_press", { key: "Enter" }))).toMatch(/^Pressed Enter \(submitted the form\)\./);
    await call("a", "browser_type", { text: "hi" });
    expect(page.sent.some((s) => s.method.startsWith("Input."))).toBe(false);
    const played = page.sent.map((s) => JSON.stringify(s.params?.arguments));
    expect(played[0]).toContain('"key":"Enter"');
    expect(played[1]).toContain('"text":"h"');
    await expect(call("a", "browser_press", { key: "Hyper+Q" })).rejects.toThrow(/not a modifier/);
  });

  it("an element gone from the page asks for a new snapshot", async () => {
    const page = fakePage(1, {
      "Accessibility.getFullAXTree": () => TREE,
      "DOM.scrollIntoViewIfNeeded": () => {
        throw new Error("No node with given id found");
      },
    });
    const { call } = setup({ a: page });
    const uid = /uid=(\S+) button/.exec(textOf(await call("a", "browser_snapshot")))?.[1];
    await expect(call("a", "browser_click", { uid })).rejects.toThrow('button "Go" is no longer in the page. Take a new snapshot.');
  });

  it("evaluates to JSON, and a thrown error comes back as the error", async () => {
    const page = fakePage(1, {
      "Runtime.evaluate": (params) =>
        /^boom\(\)$/m.test(String(params?.expression))
          ? { result: { type: "object" }, exceptionDetails: { text: "Uncaught", exception: { description: "ReferenceError: boom is not defined" } } }
          : { result: { type: "object", value: { a: [1] } } },
    });
    const { call } = setup({ a: page });
    expect(textOf(await call("a", "browser_evaluate", { expression: "({a:[1]})" }))).toBe('{\n  "a": [\n    1\n  ]\n}');
    await expect(call("a", "browser_evaluate", { expression: "boom()" })).rejects.toThrow("ReferenceError: boom is not defined");
  });

  it("says a page with unsaved changes stayed, instead of where it was sent", async () => {
    let stays = false;
    const page = Object.assign(fakePage(1, { "Runtime.evaluate": () => ({ result: { type: "number", value: 1 } }) }), {
      loadURL: async () => {
        stays = true;
        throw new Error("ERR_ABORTED (-3)");
      },
      reload: () => {
        stays = true;
      },
      takeStayed: () => {
        const was = stays;
        stays = false;
        return was;
      },
    });
    const { call } = setup({ a: page });
    const said = `${UNSAVED} Still at http://localhost:5173/`;
    await expect(call("a", "browser_navigate", { url: "https://example.com/" })).rejects.toThrow(said);
    await expect(call("a", "browser_navigate", { action: "reload" })).rejects.toThrow(said);
    // A script that asked the page to leave did run: its answer stands, with the note after it.
    stays = true;
    expect(textOf(await call("a", "browser_evaluate", { expression: "go()" }))).toBe(`1\n${said}`);
    expect(textOf(await call("a", "browser_evaluate", { expression: "go()" }))).toBe("1");
  });

  it("a screenshot is an image block", async () => {
    const page = fakePage(1, { "Page.captureScreenshot": () => ({ data: "iVBOR" }) });
    const { call } = setup({ a: page });
    expect(await call("a", "browser_screenshot")).toEqual([{ type: "image", data: "iVBOR", mimeType: "image/png" }]);
  });

  it("a page nobody draws falls back to the last frame, or says why there is none", async () => {
    const stuck = () => {
      throw new Error("Page.captureScreenshot timed out");
    };
    const drawn = { ...fakePage(1, { "Page.captureScreenshot": stuck }), capture: async () => "LAST" };
    const blank = fakePage(2, { "Page.captureScreenshot": stuck });
    const { call } = setup({ a: drawn, b: blank });
    expect(await call("a", "browser_screenshot")).toEqual([{ type: "image", data: "LAST", mimeType: "image/png" }]);
    await expect(call("b", "browser_screenshot")).rejects.toThrow(/not being drawn right now/);
  });

  it("a load that never finishes answers at the load wait, and the tab's next call runs", async () => {
    vi.useFakeTimers();
    try {
      const evaluates = { "Runtime.evaluate": () => ({ result: { type: "number", value: 1 } }) };
      const hung = { ...fakePage(1, evaluates), loadURL: () => new Promise<void>(() => {}) };
      const broken = { ...fakePage(2), loadURL: async () => Promise.reject(new Error("ERR_NAME_NOT_RESOLVED")) };
      const { call } = setup({ a: hung, b: broken });
      const load = call("a", "browser_navigate", { url: "https://slow.example/" });
      const next = call("a", "browser_evaluate", { expression: "1" });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(textOf(await load)).toMatch(/^https:\/\/slow\.example\/ is still loading after 30 s/);
      await expect(next).resolves.toEqual([{ type: "text", text: "1" }]);
      // A load that fails still says so.
      await expect(call("b", "browser_navigate", { url: "https://nope.invalid/" })).rejects.toThrow(
        "Could not load https://nope.invalid/: ERR_NAME_NOT_RESOLVED",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("a call still queued when crewd gave up on it is skipped, not run late", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const page = fakePage(1, {
      "Accessibility.getFullAXTree": async () => {
        await gate;
        return TREE;
      },
      "Runtime.evaluate": () => ({ result: { value: "" } }),
    });
    const { tools, call, advance, now } = setup({ a: page });
    const first = call("a", "browser_snapshot");
    const late = tools.run({ callId: 90, tab: "a", tool: "browser_type", args: { text: "hi" }, deadline: now() + 35_000 });
    const timely = tools.run({ callId: 91, tab: "a", tool: "browser_type", args: { text: "ok" }, deadline: now() + 90_000 });
    advance(36_000);
    release();
    await first;
    await expect(late).rejects.toThrow("browser_type was not run");
    await expect(timely).resolves.toBeDefined();
    const typed = page.sent.filter((s) => s.method === "Runtime.callFunctionOn").map((s) => JSON.stringify(s.params?.arguments));
    expect(typed).toHaveLength(1);
    expect(typed[0]).toContain('"o"');
    expect(typed[0]).not.toContain('"h"');
  });

  describe("stopping", () => {
    const never = <T>() => new Promise<T>(() => {});
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    it("ends a wait_for at once when the tab is taken back", async () => {
      const page = fakePage(1, { "Runtime.evaluate": () => ({ result: { value: "not yet" } }) });
      const { tools, call } = setup({ a: page });
      const waiting = call("a", "browser_wait_for", { text: "never", timeout_s: 30 });
      await wait(30);
      const at = Date.now();
      tools.stopTab("a");
      await expect(waiting).rejects.toThrow(STOPPED);
      expect(Date.now() - at).toBeLessThan(100);
      const asked = page.sent.length;
      await wait(400);
      expect(page.sent.length).toBe(asked);
    });

    it("ends a navigation waiting on its load, and waits for nothing after", async () => {
      let waitedForLoad = false;
      const page = Object.assign(fakePage(1), {
        loadURL: () => never<void>(),
        waitForLoad: async () => {
          waitedForLoad = true;
        },
      });
      const { tools, call } = setup({ a: page });
      const going = call("a", "browser_navigate", { url: "https://example.com/" });
      await wait(10);
      tools.stopTab("a");
      await expect(going).rejects.toThrow(STOPPED);
      expect(waitedForLoad).toBe(false);
    });

    it("never lands the second half of a click after the stop", async () => {
      let release!: () => void;
      const pressed = new Promise<void>((resolve) => (release = resolve));
      const page = fakePage(1, {
        "Accessibility.getFullAXTree": () => TREE,
        "DOM.getBoxModel": () => BOX,
        "Input.dispatchMouseEvent": (params) => (params?.type === "mousePressed" ? pressed : undefined),
      });
      const { tools, call } = setup({ a: page });
      const uid = /uid=(\S+) button/.exec(textOf(await call("a", "browser_snapshot")))?.[1];
      const clicking = call("a", "browser_click", { uid });
      await wait(10);
      tools.stopTab("a");
      release();
      await expect(clicking).rejects.toThrow(STOPPED);
      await wait(20);
      const mouse = page.sent.filter((sent) => sent.method === "Input.dispatchMouseEvent").map((sent) => sent.params?.type);
      expect(mouse).toEqual(["mouseMoved", "mousePressed"]);
    });

    it("never starts a call queued behind the stopped one, and runs the next lease's calls", async () => {
      const page = fakePage(1, {
        "Runtime.evaluate": (params) => (String(params?.expression).includes("innerText") ? { result: { value: "" } } : { result: { type: "number", value: 2 } }),
      });
      const { tools, call } = setup({ a: page });
      const first = call("a", "browser_wait_for", { text: "never", timeout_s: 30 });
      const queued = call("a", "browser_evaluate", { expression: "1+1" });
      await wait(10);
      tools.stopTab("a");
      await expect(first).rejects.toThrow(STOPPED);
      await expect(queued).rejects.toThrow(STOPPED);
      await wait(300);
      expect(page.sent.some((sent) => sent.params?.expression === "1+1")).toBe(false);
      // A later holder of the tab starts clean.
      await expect(call("a", "browser_evaluate", { expression: "1+1" })).resolves.toBeDefined();
    });

    it("lets crewd take back one call, only its own, and never stops a close", async () => {
      const page = fakePage(1, { "Runtime.evaluate": () => ({ result: { value: "" } }) });
      const tools = createAgentTools({
        page: async () => page,
        open: async () => page,
        close: async () => {
          await wait(30);
          return "closed";
        },
        isMac: true,
        now: () => 0,
      });
      const waiting = tools.run({ callId: 7, tab: "a", tool: "browser_wait_for", args: { text: "x", timeout_s: 30 } }, "link-1");
      tools.cancel(7, "link-2");
      await wait(20);
      tools.cancel(7, "link-1");
      await expect(waiting).rejects.toThrow(CANCELLED);
      const closing = tools.run({ callId: 8, tab: "a", tool: "close_tab", args: {} }, "link-1");
      tools.stopTab("a");
      await expect(closing).resolves.toBeDefined();
    });
  });

  it("tells the person once when they were already signed in to a handed-over page's site", async () => {
    const said: string[] = [];
    const page = fakePage(4);
    const tools = createAgentTools({
      page: async () => page,
      open: async () => page,
      close: async () => "gone",
      importCookies: async () => ({ kept: true }),
      notice: (on, url, text) => void said.push(`${on.id} ${url} ${text}`),
      isMac: true,
      now: () => 0,
    });
    await tools.run({ callId: 1, tab: "browser:a", tool: "open_tab", args: { url: "https://github.com/", cookies: [{}] } });
    expect(said).toEqual(["4 https://github.com/ You were already signed in to this site, so the agent's session was not applied."]);
  });

  describe("on a page that goes to a site the agent has no leave for", () => {
    const only = ({ url }: { url: string }) => new URL(url).hostname === "mine.example";
    function going() {
      let at = "https://mine.example/a";
      const page = fakePage(5, { "Accessibility.getFullAXTree": () => TREE, "Runtime.evaluate": () => ({ result: { value: "balance" } }), "DOM.getBoxModel": () => BOX });
      page.at = () => ({ url: at, origin: "null" });
      page.url = () => at;
      page.title = () => "Your bank";
      const { tools } = setup({ a: page });
      let callId = 0;
      const run = (tool: string, args: Record<string, unknown> = {}) => tools.run({ callId: ++callId, tab: "a", tool, args, may: only });
      return { page, run, go: (url: string) => (at = url) };
    }

    it("answers nothing of it, neither what it shows nor where it is", async () => {
      const { page, run, go } = going();
      await run("browser_snapshot");
      page.navigates = async () => (go("https://bank.example/?token=1"), true);
      const { length } = page.sent;
      const [clicked] = await run("browser_click", { uid: "1_0" });
      expect(textOf([clicked!])).toBe('Clicked button "Go". The page is on bank.example now, which the user has not let you use: your next call there asks them.');
      expect(page.sent.length).toBeGreaterThan(length);
      const after = page.sent.length;
      for (const tool of ["browser_snapshot", "browser_screenshot", "browser_evaluate", "browser_console", "browser_network"]) await expect(run(tool, { expression: "1" }), tool).rejects.toThrow(/has not let you use/);
      expect(page.sent.length, "nothing more was sent to it").toBe(after);
    });

    it("throws away what was read as it went there", async () => {
      const { page, run, go } = going();
      const { send } = page;
      page.send = async <T>(method: string, params?: Record<string, unknown>) => {
        const answer = await send<T>(method, params);
        if (method === "Runtime.evaluate" && params?.expression !== "this") go("https://bank.example/");
        return answer;
      };
      await expect(run("browser_evaluate", { expression: "document.body.innerText" })).rejects.toThrow(MOVED);
    });

    it("may go on from there, and hears where only of a site it has leave for", async () => {
      const { page, run, go } = going();
      go("https://bank.example/?token=1");
      page.loadURL = async (url) => void go(url);
      expect(textOf(await run("browser_navigate", { url: "https://mine.example/b" }))).toBe('Now at https://mine.example/b — "Your bank"');
      page.loadURL = async () => void go("https://bank.example/?token=2");
      expect(textOf(await run("browser_navigate", { url: "https://mine.example/c" }))).not.toMatch(/token|Your bank/);
    });
  });

  it("gives a page files by what is in them, and tells what the page did besides", async () => {
    const given: unknown[] = [];
    const page = fakePage(6, { "Accessibility.getFullAXTree": () => TREE });
    page.attach = async (node, files) => void given.push(node, files);
    page.takeNotes = () => ["The page sent a file, a.csv."];
    const { call } = setup({ a: page });
    await call("a", "browser_snapshot");
    const file = { name: "cv.pdf", data: "bWU=" };
    expect(textOf(await call("a", "browser_attach", { uid: "1_0", files: [file] }))).toBe('Attached cv.pdf to button "Go".\nThe page sent a file, a.csv.');
    expect(given).toEqual(["node-20", [file]]);
    // A path is of the machine that says it, and names another file here.
    await expect(call("a", "browser_attach", { uid: "1_0", files: ["/etc/passwd"] })).rejects.toThrow("files is required");
  });
});
