import type { ProcessMetric } from "electron";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getAppMetrics: () => [], whenReady: () => Promise.resolve() } }));
vi.mock("./trace", async () => (await import("./trace-recorder")).mockedTrace());

const { classify, sampleLines, serviceName } = await import("./memory-trace");

const metric = (pid: number, type: ProcessMetric["type"], mb: number, extra: Partial<ProcessMetric> = {}): ProcessMetric =>
  ({
    pid,
    type,
    creationTime: 0,
    cpu: { percentCPUUsage: 1.25, idleWakeupsPerSecond: 0 },
    memory: { workingSetSize: mb * 1024, peakWorkingSetSize: mb * 2048 },
    ...extra,
  }) as ProcessMetric;

const METRICS = [
  metric(1, "Browser", 200),
  metric(2, "GPU", 900),
  metric(3, "Utility", 40, { serviceName: "network.mojom.NetworkService" }),
  metric(4, "Utility", 20, { serviceName: "storage.mojom.StorageService" }),
  metric(5, "Tab", 860),
  metric(6, "Tab", 150),
  metric(7, "Tab", 90),
  metric(8, "Tab", 30),
  metric(9, "Zygote", 5),
];

describe("classify", () => {
  it("names each process by what it is to Crew, and joins guests by pid", () => {
    const sample = classify(METRICS, new Set([5]), [
      { pid: 6, tab: "browser:a", state: "visible" },
      { pid: 7, tab: "browser:b", state: "hidden" },
      { pid: 7, tab: "browser:c", state: "held" },
    ]);
    expect(sample.rows.map((row) => [row.pid, row.kind, row.service, row.tabs, row.state])).toEqual([
      [1, "main", null, null, null],
      [2, "gpu", null, null, null],
      [3, "network", "network", null, null],
      [4, "utility", "storage", null, null],
      [5, "window", null, null, null],
      [6, "guest", null, "browser:a", "visible"],
      // Two pages of one site share a process; an agent's hold wins.
      [7, "guest", null, "browser:b,browser:c", "held"],
      // A renderer nobody claimed: a popup, DevTools, a sign-in window.
      [8, "other", null, null, null],
      [9, "other", null, null, null],
    ]);
    expect(sample.byKind).toEqual({ main: 200, window: 860, gpu: 900, network: 40, utility: 20, guest: 240, other: 35 });
    expect(sample.totalMb).toBe(2295);
    expect(sample.guests).toBe(3);
    expect(sample.guestsMb).toBe(240);
    expect(sample.rows[0]?.peakMb).toBe(400);
    expect(sample.rows[0]?.privateMb).toBeNull();
  });

  it("names a guest whose tab is not known yet, and survives missing numbers", () => {
    const sample = classify([metric(6, "Tab", 10), { ...metric(1, "Browser", 0), memory: {} } as unknown as ProcessMetric], new Set(), [
      { pid: 6, tab: null, state: "unknown" },
    ]);
    expect(sample.rows.map((row) => [row.kind, row.tabs, row.state, row.mb])).toEqual([
      ["guest", "?", "unknown", 10],
      ["main", null, null, 0],
    ]);
  });

  it("shortens a utility's service name", () => {
    expect(serviceName("audio.mojom.AudioService")).toBe("audio");
    expect(serviceName(undefined)).toBeNull();
  });
});

describe("sampleLines", () => {
  it("writes one summary and one line per process, numbered alike, with ids and never an address", () => {
    const sample = classify(METRICS, new Set([5]), [{ pid: 6, tab: "browser:a", state: "visible" }]);
    const lines = sampleLines(sample, 7, "tick");
    expect(lines[0]).toEqual([
      "memory.sample",
      expect.objectContaining({ sample: 7, reason: "tick", processes: 9, total_mb: 2295, guests: 1, guests_mb: 150, window_mb: 860, gpu_mb: 900 }),
    ]);
    expect(lines.slice(1).every(([message, fields]) => message === "memory.process" && fields.sample === 7)).toBe(true);
    expect(JSON.stringify(lines)).not.toMatch(/https?:/);
    // Within the trace's own limit on fields per line.
    expect(lines.every(([, fields]) => Object.keys(fields).length <= 24)).toBe(true);
  });
});
