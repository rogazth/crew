import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  saved: null as string | null,
  down: false,
  set: [] as string[][],
  order: vi.fn(),
  held: null as Promise<void> | null,
}));
vi.mock("../lib/client", () => ({
  client: {
    request: async (method: string, { value }: { value?: string }) => {
      if (fake.down) throw new Error("down");
      if (method === "state_set") return void fake.set.push(JSON.parse(value!) as string[]);
      const answer = fake.saved;
      await fake.held;
      return answer;
    },
  },
}));
vi.mock("./sessions", () => ({ orderBots: fake.order, useSessions: { getState: () => ({ lists: { w: { bots: ["a", "b", "c", "d"] } } }) } }));

let pinned: typeof import("./pinned");
const now = () => pinned.usePinned.getState().w;

beforeEach(async () => {
  Object.assign(fake, { saved: null, down: false, set: [], held: null });
  fake.order.mockClear();
  vi.resetModules();
  pinned = await import("./pinned");
});

describe("where a bot goes", () => {
  beforeEach(async () => {
    fake.saved = '["a","b"]';
    await pinned.readPinned("w");
  });

  it("is last among the featured, or where it was dropped", async () => {
    await pinned.placeBot("w", "c", { pinned: true });
    expect(now()).toEqual(["a", "b", "c"]);
    await pinned.placeBot("w", "d", { pinned: true, after: null });
    await pinned.placeBot("w", "c", { pinned: true, after: "d" });
    expect(now()).toEqual(["d", "c", "a", "b"]);
    expect(fake.set.at(-1)).toEqual(now());
    expect(fake.order).not.toHaveBeenCalled();
  });

  it("is back where it was in the list, or where it was dropped", async () => {
    await pinned.placeBot("w", "a", { pinned: false });
    expect(now()).toEqual(["b"]);
    expect(fake.order).not.toHaveBeenCalled();
    await pinned.placeBot("w", "b", { pinned: false, after: "d" });
    expect(now()).toEqual([]);
    expect(fake.order).toHaveBeenCalledWith("w", ["a", "c", "d", "b"]);
  });

  it("asks for nothing when it is dropped where it was", async () => {
    await pinned.placeBot("w", "b", { pinned: true, after: "a" });
    expect(fake.set).toEqual([]);
  });
});

it("reads the saved ones before it writes over them, when they could not be read before", async () => {
  Object.assign(fake, { saved: '["a"]', down: true });
  await pinned.readPinned("w");
  expect(now()).toEqual([]);
  fake.down = false;
  await pinned.placeBot("w", "b", { pinned: true });
  expect(fake.set).toEqual([["a", "b"]]);
});

it("keeps what was changed while an answer was on its way", async () => {
  await pinned.readPinned("w");
  let answer = () => {};
  fake.held = new Promise((done) => (answer = done));
  const asked = pinned.readPinned("w");
  await pinned.placeBot("w", "a", { pinned: true });
  answer();
  await asked;
  expect(now()).toEqual(["a"]);
});
