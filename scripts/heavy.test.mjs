import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

test.runIf(process.platform === "linux")("what takes room here waits, is capped, and leaves nothing behind", { timeout: 60_000 }, () => {
  const ran = spawnSync("python3", ["scripts/heavy_test.py"], { encoding: "utf8", env: { ...process.env, CREW_HEAVY: "" } });
  expect(ran.status, ran.stderr).toBe(0);
});
