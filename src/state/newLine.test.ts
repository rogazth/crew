import { beforeEach, expect, it, vi } from "vitest";

/** `a` is the agent's, `m` the person's, `.` draws nothing. One letter a block. */
const chat = vi.hoisted(() => ({ blocks: "", from: 1, ready: true, hears: new Set<() => void>(), gone: (_: Set<string>) => {} }));
vi.mock("./sessions", () => ({ onSessionsGone: (hear: typeof chat.gone) => (chat.gone = hear) }));
vi.mock("./transcripts", () => ({
  lastPosOf: () => (chat.ready ? chat.blocks.length : null),
  agentRowIn: (_: string, from: number, to: number) => {
    if (from < chat.from) return null;
    const at = chat.blocks.slice(0, to).indexOf("a", from - 1);
    return at < 0 ? null : `row ${at + 1}`;
  },
  onChat: (_: string, hear: () => void) => (chat.hears.add(hear), () => chat.hears.delete(hear)),
}));
let front = true;
const fronts = new Set<() => void>();
vi.mock("./front", () => ({ isInFront: () => front, onFront: (hear: () => void) => (fronts.add(hear), () => fronts.delete(hear)) }));

let line: typeof import("./newLine");
let said: () => string | undefined;
const now = (more: Partial<typeof chat>) => {
  Object.assign(chat, more);
  for (const hear of [...chat.hears]) hear();
};
const goes = (more: string) => now({ blocks: chat.blocks + more });
const turn = (is: boolean) => {
  front = is;
  for (const hear of [...fronts]) hear();
};
const open = () => {
  const read = line.followRead("s");
  const hide = read.show();
  return () => (hide(), read.stop());
};

beforeEach(async () => {
  vi.resetModules();
  chat.hears.clear();
  fronts.clear();
  Object.assign(chat, { blocks: "ma", from: 1, ready: true });
  front = true;
  line = await import("./newLine");
  said = () => line.newRowOf("s");
});

it("says nothing of a chat that is seen for the first time, nor of what comes while it is seen", () => {
  open();
  expect(said()).toBeUndefined();
  goes("maa");
  expect(said()).toBeUndefined();
});

it("is over the first of what came while it was closed, stays, and is gone the next time", () => {
  open()();
  goes("aa");
  const close = open();
  expect(said()).toBe("row 3");
  goes("ma");
  expect(said()).toBe("row 3");
  close();
  open();
  expect(said()).toBeUndefined();
});

it("is never over what the person said, nor over what draws nothing", () => {
  open()();
  goes("m");
  const close = open();
  expect(said()).toBeUndefined();
  // The answer is seen as it comes.
  goes("a");
  expect(said()).toBeUndefined();
  close();
  goes("m.a");
  open();
  expect(said()).toBe("row 7");
});

it("waits for the chat to be read before it says what is new", () => {
  open()();
  now({ ready: false });
  open();
  now({ ready: true, blocks: "maa" });
  expect(said()).toBe("row 3");
});

it("comes with the older ones when it is further back than what is here", () => {
  open()();
  Object.assign(chat, { blocks: "maaaaaaa", from: 6 });
  open();
  expect(said()).toBeUndefined();
  now({ from: 1 });
  expect(said()).toBe("row 3");
});

it("counts what comes while the window is behind, and stays once it is back", () => {
  open();
  turn(false);
  goes("a");
  expect(said()).toBe("row 3");
  turn(true);
  goes("a");
  expect(said()).toBe("row 3");
  turn(false);
  turn(true);
  expect(said()).toBe("row 3");
  turn(false);
  goes("m");
  expect(said()).toBe("row 3");
  goes("a");
  expect(said()).toBe("row 6");
});

it("is there before a chat that is drawn but not on screen comes back", () => {
  const read = line.followRead("s");
  read.show()();
  goes("a");
  expect(said()).toBe("row 3");
  read.show();
  expect(said()).toBe("row 3");
});

it("stays while the chat is still open somewhere else", () => {
  open()();
  goes("a");
  const [first, second] = [open(), open()];
  first();
  expect(said()).toBe("row 3");
  second();
  expect(said()).toBeUndefined();
});

it("starts to count again in one marked as read, and forgets the ones that are gone", () => {
  for (const forget of [() => line.forgetRead(["s"]), () => chat.gone(new Set(["s"]))]) {
    open()();
    goes("a");
    forget();
    open()();
    expect(said()).toBeUndefined();
  }
});
