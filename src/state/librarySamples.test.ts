import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { SAMPLES } from "./librarySamples.pretend";

const REAL = fileURLToPath(new URL("samples/", import.meta.url));

test("every sample that is a real file says its real size and holds it, and all of them are light", async () => {
  const names = readdirSync(REAL);
  let all = 0;
  for (const name of names) {
    const onDisk = readFileSync(REAL + name);
    const sample = SAMPLES.find((one) => one.name === name)!;
    expect(sample.size, name).toBe(onDisk.length);
    expect(Buffer.from(await (await sample.holds()).arrayBuffer()).equals(onDisk), name).toBe(true);
    all += onDisk.length;
  }
  expect(all).toBeLessThan(1_500_000);
  for (const sample of SAMPLES) expect(sample.size, sample.name).toBeGreaterThan(0);
});
