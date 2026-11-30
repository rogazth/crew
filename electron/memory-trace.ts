// Where the app's memory goes, in the trace `crew trace` reads: every minute,
// and soon after a page's guest comes or goes, one `memory.sample` with the
// totals by kind of process, and one `memory.process` per process with the
// same `sample` number. A guest's line says which tab it is and whether it is
// on screen, kept warm out of sight, or held by an agent. Never a URL or a
// title: tabs are named by their ids.
//
// The record needs no external tool: Electron's own `app.getAppMetrics()`,
// joined to pages through `getOSProcessId()`. Its cost is one metrics call a
// minute and, per live guest, one isolated-world read of `visibilityState`.

import { app, type ProcessMetric, type WebContents } from "electron";
import { trace } from "./trace";

/** What a process is to Crew. */
export type ProcessKind = "main" | "window" | "gpu" | "network" | "utility" | "guest" | "other";

/** A guest as the record names it: its tab when the window has said, and whether anyone sees it. */
export type GuestState = "visible" | "hidden" | "held" | "unknown";
export type GuestInfo = { pid: number; tab: string | null; state: GuestState };

export type ProcessRow = {
  kind: ProcessKind;
  pid: number;
  /** Resident memory, rounded to the MB. */
  mb: number;
  peakMb: number;
  /** What the OS reports as the process's own (Windows); null where it does not. */
  privateMb: number | null;
  cpu: number;
  /** A utility's service, shortened ("network", "audio", "storage"). */
  service: string | null;
  /** The tabs a guest process serves (one, or several pages of one site), comma-separated. */
  tabs: string | null;
  state: GuestState | null;
};

export type Sample = {
  rows: ProcessRow[];
  totalMb: number;
  byKind: Record<ProcessKind, number>;
  guests: number;
  guestsMb: number;
  cpu: number;
};

const KINDS: readonly ProcessKind[] = ["main", "window", "gpu", "network", "utility", "guest", "other"];
const mb = (kb: number | undefined) => (typeof kb === "number" && Number.isFinite(kb) ? Math.round(kb / 1024) : 0);

/** "network.mojom.NetworkService" -> "network"; "audio.mojom.AudioService" -> "audio". */
export function serviceName(name: string | undefined): string | null {
  if (!name) return null;
  const head = name.split(".")[0]?.toLowerCase() ?? "";
  return head || null;
}

/** A state for a process several guests share: held beats visible beats hidden. */
function strongest(states: GuestState[]): GuestState {
  for (const state of ["held", "visible", "hidden"] as const) if (states.includes(state)) return state;
  return "unknown";
}

/**
 * Each process, by kind, joined to the window's pid and the guests' pids.
 * Pure, so it is tested with made-up metrics.
 */
export function classify(metrics: readonly ProcessMetric[], windowPids: ReadonlySet<number>, guests: readonly GuestInfo[]): Sample {
  const byPid = new Map<number, GuestInfo[]>();
  for (const guest of guests) {
    const list = byPid.get(guest.pid) ?? [];
    list.push(guest);
    byPid.set(guest.pid, list);
  }
  const rows: ProcessRow[] = metrics.map((metric) => {
    const served = byPid.get(metric.pid);
    let kind: ProcessKind;
    let service: string | null = null;
    if (metric.type === "Browser") kind = "main";
    else if (metric.type === "GPU") kind = "gpu";
    else if (metric.type === "Utility") {
      service = serviceName(metric.serviceName ?? metric.name);
      kind = service === "network" ? "network" : "utility";
    } else if (metric.type === "Tab" && windowPids.has(metric.pid)) kind = "window";
    else if (metric.type === "Tab" && served) kind = "guest";
    else kind = "other";
    const tabs = kind === "guest" && served ? served.map((guest) => guest.tab ?? "?").join(",") : null;
    return {
      kind,
      pid: metric.pid,
      mb: mb(metric.memory.workingSetSize),
      peakMb: mb(metric.memory.peakWorkingSetSize),
      privateMb: typeof metric.memory.privateBytes === "number" ? mb(metric.memory.privateBytes) : null,
      cpu: Math.round((metric.cpu?.percentCPUUsage ?? 0) * 10) / 10,
      service,
      tabs,
      state: kind === "guest" && served ? strongest(served.map((guest) => guest.state)) : null,
    };
  });
  const byKind = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<ProcessKind, number>;
  for (const row of rows) byKind[row.kind] += row.mb;
  return {
    rows,
    totalMb: rows.reduce((sum, row) => sum + row.mb, 0),
    byKind,
    guests: guests.length,
    guestsMb: byKind.guest,
    cpu: Math.round(rows.reduce((sum, row) => sum + row.cpu, 0) * 10) / 10,
  };
}

/** The sample's lines, as the trace holds them. */
export function sampleLines(sample: Sample, id: number, reason: string): Array<[string, Record<string, string | number | null>]> {
  const summary: Record<string, string | number | null> = {
    sample: id,
    reason,
    processes: sample.rows.length,
    total_mb: sample.totalMb,
    guests: sample.guests,
    guests_mb: sample.guestsMb,
    cpu: sample.cpu,
  };
  for (const kind of KINDS) if (kind !== "guest") summary[`${kind}_mb`] = sample.byKind[kind];
  const lines: Array<[string, Record<string, string | number | null>]> = [["memory.sample", summary]];
  for (const row of sample.rows) {
    lines.push([
      "memory.process",
      {
        sample: id,
        kind: row.kind,
        pid: row.pid,
        mb: row.mb,
        peak_mb: row.peakMb,
        private_mb: row.privateMb,
        cpu: row.cpu,
        service: row.service,
        tab: row.tabs,
        state: row.state,
      },
    ]);
  }
  return lines;
}

// ---- the sampler --------------------------------------------------------------

const EVERY_MS = 60_000;
/** Guests come and go in bursts (a window opening restores many): one sample after the burst. */
const SETTLE_MS = 2000;
const VISIBILITY_MS = 500;

export type MemorySources = {
  /** Every live page guest. */
  guests(): WebContents[];
  /** The app's own windows' webContents (the shell, not pages or popups). */
  windows(): WebContents[];
  /** The tab a guest shows, once the window has said. */
  tabOf?(guest: WebContents): string | null;
  /** Whether an agent holds that tab. */
  held?(tab: string): boolean;
};

/** Whether a guest is drawn: read in an isolated world, which the page cannot see. */
async function visibility(guest: WebContents): Promise<"visible" | "hidden" | "unknown"> {
  try {
    const read = guest.executeJavaScriptInIsolatedWorld(1999, [{ code: "document.visibilityState" }]);
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), VISIBILITY_MS).unref?.());
    const state = await Promise.race([read, timeout]);
    return state === "visible" ? "visible" : state === "hidden" ? "hidden" : "unknown";
  } catch {
    return "unknown";
  }
}

let sources: MemorySources | null = null;
let samples = 0;
let soon: ReturnType<typeof setTimeout> | null = null;

async function sampleNow(reason: string): Promise<void> {
  const from = sources;
  if (!from) return;
  const pidOf = (contents: WebContents) => {
    try {
      return contents.isDestroyed() ? 0 : contents.getOSProcessId();
    } catch {
      return 0;
    }
  };
  const windowPids = new Set(from.windows().map(pidOf).filter((pid) => pid > 0));
  const guests: GuestInfo[] = await Promise.all(
    from
      .guests()
      .filter((guest) => !guest.isDestroyed())
      .map(async (guest) => {
        const tab = from.tabOf?.(guest) ?? null;
        const state: GuestState = tab && from.held?.(tab) ? "held" : await visibility(guest);
        return { pid: pidOf(guest), tab, state };
      }),
  );
  const sample = classify(app.getAppMetrics(), windowPids, guests.filter((guest) => guest.pid > 0));
  samples += 1;
  for (const [message, fields] of sampleLines(sample, samples, reason)) trace.info(message, fields);
}

/** A guest came or went: a sample once the burst settles. */
export function noteGuestsChanged(): void {
  if (!sources || soon) return;
  soon = setTimeout(() => {
    soon = null;
    void sampleNow("guests").catch(() => {});
  }, SETTLE_MS);
  soon.unref?.();
}

/** Starts the minute-by-minute record. Once, from main, after the trace is open. */
export function startMemoryTrace(from: MemorySources): void {
  if (sources) return;
  sources = from;
  // Metrics are only there once the app is ready.
  void app.whenReady().then(() => {
    const timer = setInterval(() => void sampleNow("tick").catch(() => {}), EVERY_MS);
    timer.unref?.();
    void sampleNow("start").catch(() => {});
  });
}
