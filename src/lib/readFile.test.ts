import { beforeEach, expect, it, vi } from "vitest";

type Ask = { path: string; offset: number; length: number };
const fake = vi.hoisted(() => ({ asked: [] as Ask[], answers: [] as (() => void)[], files: new Map<string, Uint8Array>(), size: null as number | null }));
vi.mock("./client", () => ({
  client: {
    request: (_method: string, ask: Ask) =>
      new Promise((done, failed) => {
        fake.asked.push(ask);
        fake.answers.push(() => {
          const file = fake.files.get(ask.path);
          if (!file) return failed(new Error("No such file"));
          done({ size: fake.size ?? file.length, data: Buffer.from(file.subarray(ask.offset, ask.offset + ask.length)).toString("base64") });
        });
      }),
  },
}));

const { MOST, readFile } = await import("./readFile");
const { CHUNK } = await import("./upload");
const file = (pieces: number) => Uint8Array.from({ length: pieces * CHUNK - 5 }, (_, at) => (at * 7) % 251);
const settle = () => new Promise((done) => setTimeout(done));
async function answer(many = Infinity) {
  await settle();
  for (let at = 0; at < many && fake.answers.length > 0; at += 1) {
    fake.answers.shift()!();
    await settle();
  }
}

beforeEach(() => {
  fake.asked.length = 0;
  fake.size = null;
  fake.files = new Map([["a", file(5)], ["b", file(5)], ["now", file(1)]]);
});

it("reads a file whole, in small pieces and a few at once", async () => {
  const reading = readFile("a", "far", { type: "image/png" });
  await answer(1);
  expect(fake.asked.length).toBeLessThanOrEqual(1 + 32);
  expect(Math.max(...fake.asked.map(({ length }) => length))).toBe(CHUNK);
  await answer();
  const blob = await reading;
  expect(blob.type).toBe("image/png");
  expect(Buffer.from(await blob.arrayBuffer()).equals(Buffer.from(fake.files.get("a")!))).toBe(true);
});

it("puts what the person waits for before the rest of its machine", async () => {
  const [a, b] = [readFile("a", "slow"), readFile("b", "slow")];
  await settle();
  const now = readFile("now", "slow", { urgent: true });
  await settle();
  expect(fake.asked.map(({ path }) => path)).toEqual(["a", "b"]);
  await answer(1);
  expect(fake.asked[2]!.path).toBe("now");
  await answer();
  await Promise.all([a, b, now]);
});

it("asks for no more of one that is too large, is not there, or nobody wants now", async () => {
  fake.size = MOST + 1;
  const large = expect(readFile("a", "one")).rejects.toThrow("too large");
  await answer();
  await large;
  const gone = expect(readFile("gone", "two")).rejects.toThrow("No such file");
  await answer();
  await gone;
  expect(fake.asked).toHaveLength(2);
  fake.size = null;
  const stop = new AbortController();
  const left = expect(readFile("a", "three", { signal: stop.signal })).rejects.toThrow();
  await settle();
  stop.abort();
  await answer();
  await left;
  expect(fake.asked.length).toBeLessThanOrEqual(3 + 2);
});
