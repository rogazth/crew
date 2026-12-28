import type { WindowSnapshot } from "../protocol";

type Part = keyof WindowSnapshot;

/** How long after it was asked for it still answers, and is kept: what a window reads as it connects comes within this. */
const LASTS_MS = 5_000;

const PART_OF: Record<string, Part> = {
  workspace_list: "workspaces",
  session_list: "sessions",
  session_get: "sessions",
  process_list: "processes",
  settings_list: "settings",
};

/** What each event makes old. */
const OLD_WITH: Record<string, readonly Part[]> = {
  "workspace-changed": ["workspaces", "sessions", "processes"],
  "workspaces-joined": ["workspaces", "sessions", "processes"],
  "session-created": ["sessions"],
  "sessions-deleted": ["sessions"],
  "session-updated": ["sessions"],
  "session-status": ["sessions"],
  "session-turn": ["sessions"],
  "process-changed": ["processes"],
  "process-removed": ["processes"],
  "settings-changed": ["settings"],
};

/** The calls that change nothing in it, by how they are named. Any other may, so what is read after it is asked for. */
const CHANGES_NOTHING = /_(get|list|tail|status|info|inspect|keys|pending|context|runs)$|^(ping|state_.*|active_workspace_set|usage_read|workspace_home|agent_installed|agent_models)$/;

/**
 * One answer for the hundred reads a window makes as it connects: each workspace's sessions and services, the workspaces
 * and the settings. The first of them asks for it, and all wait for it. A read of what changed since it was asked for
 * goes to the daemon; one that was already waiting gets it, as its own answer could also have been from before.
 */
export class Snapshot {
  private asked: Promise<WindowSnapshot | null> | null = null;
  private over = false;
  private byId: Map<string, unknown> | null = null;
  private readonly old = new Set<Part>();

  constructor(private readonly ask: () => Promise<WindowSnapshot>) {}

  heard(event: string): void {
    // What it is asked for later already has it.
    if (this.asked) for (const part of OLD_WITH[event] ?? []) this.old.add(part);
  }

  /** What `method` would be answered: null to ask the daemon, now or once it is known that it is not in here. */
  answer(method: string, params: Record<string, unknown>): Promise<{ value: unknown } | null> | null {
    const part = PART_OF[method];
    if (!part) {
      if (this.asked && !CHANGES_NOTHING.test(method)) this.end();
      return null;
    }
    if (this.old.has(part) || this.over) return null;
    if (!this.asked) {
      this.asked = this.ask().catch(() => null);
      globalThis.setTimeout(() => this.end(), LASTS_MS);
    }
    return this.asked.then((all) => {
      const value = all && this.find(all, method, params);
      return value ? { value } : null;
    });
  }

  private end(): void {
    this.over = true;
    this.asked = null;
    this.byId = null;
  }

  private find(all: WindowSnapshot, method: string, params: Record<string, unknown>): unknown {
    if (method === "workspace_list") return all.workspaces;
    if (method === "settings_list") return all.settings;
    if (method === "process_list") return all.processes[String(params.workspaceId)];
    if (method === "session_list") return all.sessions[String(params.workspaceId)];
    this.byId ??= new Map(Object.values(all.sessions).flatMap((list) => (list ?? []).map((row) => [row.id, row])));
    return this.byId.get(String(params.id));
  }
}
