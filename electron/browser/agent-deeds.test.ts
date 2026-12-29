import { describe, expect, it } from "vitest";
import { createAgentTools, STOPPED, type BrowserCall, type Page } from "./agent-tools";

const FIELD = 'Mail\u202E\n\u200Bbox ' + "x".repeat(200);
const node = (id: number, role: string, name: string) => ({ nodeId: String(id), parentId: "1", ignored: false, role: { value: role }, name: { value: name }, backendDOMNodeId: id * 10 });
const TREE = {
  nodes: [
    { nodeId: "1", ignored: false, role: { value: "RootWebArea" }, name: { value: "App" }, childIds: ["2", "3", "4", "5"] },
    node(2, "button", "Go"),
    node(3, "textbox", FIELD),
    // A place to write in with no name of its own may be called by what is in it.
    node(4, "generic", "what was written before"),
    node(5, "combobox", "Size"),
  ],
};

type Told = [string | null, string | null];

function setup({ tells = () => {}, evaluate, may }: { tells?: () => void; evaluate?: (code: string) => unknown; may?: BrowserCall["may"] } = {}) {
  const told: Told[] = [];
  const page: Page = {
    id: 1,
    async send<T>(method: string, params?: Record<string, unknown>) {
      const code = String(params?.functionDeclaration ?? params?.expression ?? "");
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "f", loaderId: "one", url: page.url() } } } as T;
      if (method === "Runtime.evaluate" && code === "this") return { result: { type: "object", objectId: "self" } } as T;
      if (method === "DOM.resolveNode") return { object: { objectId: `node-${String(params?.backendNodeId)}` } } as T;
      if (method === "Accessibility.getFullAXTree") return TREE as T;
      if (method === "DOM.getBoxModel") return { model: { content: [10, 10, 30, 10, 30, 20, 10, 20] } } as T;
      return { result: { type: "undefined", value: await evaluate?.(code) } } as T;
    },
    capture: async () => null,
    covered: async (_may, _full, take) => ({ data: await take(), sites: [], count: 0 }),
    at: () => ({ url: page.url(), origin: "http://localhost:5173" }),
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
    tells: (does, what) => {
      told.push([does, what]);
      tells();
    },
  };
  const tools = createAgentTools({ page: async () => page, open: async () => page, close: async () => "closed", isMac: false, now: Date.now });
  let callId = 0;
  const call = async (tool: string, args: Record<string, unknown> = {}) => {
    const [first] = await tools.run({ callId: ++callId, tab: "a", tool, args, ...(may ? { may } : {}) });
    return first?.type === "text" ? first.text : "";
  };
  const uid = async (role: string) => new RegExp(`uid=(\\S+) ${role}`).exec(await call("browser_snapshot"))![1]!;
  return { told, tools, call, uid };
}

describe("what the window is told an agent does", () => {
  it("is each call as it begins, what it is done to once that is known, and that it is over", async () => {
    const { told, call, uid } = setup();
    const go = await uid("button");
    expect(told.splice(0)).toEqual([["read", null], [null, null]]);
    await call("browser_click", { uid: go });
    expect(told.splice(0)).toEqual([["click", null], ["click", "Go"], [null, null]]);
    await call("browser_press", { key: "Enter" });
    await call("browser_press", { key: "PageDown" });
    await call("browser_navigate", { action: "back" });
    expect(told.splice(0)).toEqual([["key", "Enter"], [null, null], ["scroll", null], [null, null], ["back", null], [null, null]]);
  });

  it("never has what is written, a script nor an address", async () => {
    const { told, call, uid } = setup();
    const [field, bare] = [await uid("textbox"), await uid("generic")];
    told.length = 0;
    // The page here writes nothing down, so filling fails: what is told is told before.
    await call("browser_fill", { uid: field, value: "hunter2" }).catch(() => {});
    await call("browser_fill", { uid: bare, value: "hunter2" }).catch(() => {});
    await call("browser_type", { text: "hunter2" });
    for (const key of ["h", "Shift+H", "2", "Space", "Alt+x"]) await call("browser_press", { key });
    await call("browser_evaluate", { expression: "'hunter2'" });
    await call("browser_navigate", { url: "https://x.example/?token=hunter2" });
    await call("browser_navigate", { action: "hunter2" }).catch(() => {});
    await call("browser_wait_for", { text: "hunter2", timeout_s: 0 }).catch(() => {});
    const said = told.filter(([does]) => does !== null);
    expect(said.map(([does]) => does)).toEqual(["type", "type", "type", "type", "type", "type", "type", "type", "type", "type", "script", "go", "go", "wait"]);
    const names = said.map(([, what]) => what).filter((what) => what !== null);
    expect(names).toHaveLength(1);
    // The page's own words come short, on one line, and with nothing unseen in them.
    expect(names[0]).toMatch(/^Mail box x+$/);
    expect(names[0]!.length).toBeLessThanOrEqual(80);
  });

  it("changes nothing of a call when it fails, and is not waited for", async () => {
    const broken = setup({
      tells: () => {
        throw new Error("the window is gone");
      },
    });
    expect(await broken.call("browser_click", { uid: await broken.uid("button") })).toMatch(/^Clicked button "Go"/);
    const never = setup({ tells: () => new Promise(() => {}) as unknown as void });
    expect(await never.call("browser_click", { uid: await never.uid("button") })).toMatch(/^Clicked button "Go"/);
  });

  it("says nothing of a page there is no leave for, and the call goes as it would", async () => {
    let let_in = true;
    const { told, call } = setup({ may: () => let_in });
    let_in = false;
    await expect(call("browser_navigate", { url: "https://x.example/" })).resolves.toBeDefined();
    expect(told).toEqual([[null, null]]);
  });

  it("is over when the person stops it, and before the next call begins", async () => {
    const { told, tools, call } = setup({ evaluate: (code) => (code.includes("stuck") ? new Promise(() => {}) : 1) });
    const stuck = call("browser_evaluate", { expression: "stuck" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(told).toEqual([["script", null]]);
    tools.stopTab("a");
    await expect(stuck).rejects.toThrow(STOPPED);
    await call("browser_snapshot");
    expect(told).toEqual([["script", null], [null, null], ["read", null], [null, null]]);
  });
});
