import { expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ asked: [] as string[], released: [] as string[], gone: new Set<string>(), hello: (_env: string) => {}, held: null as Promise<void> | null }));
vi.mock("../lib/readFile", () => ({
  readFile: async (path: string) => {
    fake.asked.push(path);
    await fake.held;
    if (fake.gone.has(path)) throw new Error("No such file");
    return new Blob();
  },
}));
let made = 0;
vi.mock("../lib/smallPicture", () => ({ smallPicture: async () => ({ url: `blob:${(made += 1)}`, width: 10, height: 10, ground: null }) }));
vi.mock("../lib/client/registry", () => ({ onConnected: (hook: (env: string) => void) => (fake.hello = hook) }));
URL.revokeObjectURL = (url) => void fake.released.push(url);

const { keyOf, showThumbnail, useThumbnails } = await import("./thumbnails");
const see = (path: string, at?: number) => {
  const small = useThumbnails.getState()[keyOf({ env: "local", path, at })];
  return small && small.url;
};
/** Puts a picture on screen. The answer takes it off. */
const show = (path: string, at?: number) => showThumbnail({ env: "local", path, at });
const settle = () => new Promise((done) => setTimeout(done, 20));

it("keeps the last ones drawn, and every one on screen", async () => {
  show("stays");
  const leave = Array.from({ length: 250 }, (_, at) => show(`${at}`));
  await settle();
  const stays = see("stays");
  expect(stays).toMatch(/^blob:/);
  leave.forEach((go) => go());
  // Back at once, as in the next chat: it never went.
  show("0");
  await settle();
  expect(fake.released).toHaveLength(49);
  expect(fake.released).not.toContain(stays);
  expect(see("0")).toMatch(/^blob:/);
  expect(see("1")).toBeUndefined();
  expect(see("249")).toMatch(/^blob:/);
  // One that was let go is read again.
  show("1");
  await settle();
  expect(fake.asked.filter((path) => path === "1")).toHaveLength(2);
  expect(see("1")).toMatch(/^blob:/);
});

it("reads two at once, the last asked for first, and none that was gone past", async () => {
  let go = () => {};
  fake.held = new Promise((done) => (go = done));
  fake.asked.length = 0;
  const leave = ["a", "b", "c", "d", "e"].map((path) => show(path));
  expect(fake.asked).toEqual(["a", "b"]);
  leave[3]!();
  go();
  fake.held = null;
  await settle();
  expect(fake.asked).toEqual(["a", "b", "e", "c"]);
  leave.filter((_, at) => at !== 3).forEach((off) => off());
});

it("tries one that is on screen again when its machine is back", async () => {
  fake.gone.add("off");
  const leave = show("off");
  await settle();
  expect(see("off")).toBeNull();
  fake.gone.clear();
  fake.hello("other");
  await settle();
  expect(see("off")).toBeNull();
  fake.hello("local");
  await settle();
  expect(see("off")).toMatch(/^blob:/);
  leave();
});

it("reads a path that was written over again for each message that shows it", async () => {
  show("shot", 1);
  show("shot", 2);
  await settle();
  expect(see("shot", 1)).toMatch(/^blob:/);
  expect(see("shot", 2)).not.toBe(see("shot", 1));
});
