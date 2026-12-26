import type { Session } from "../types";

type ByWorkspace = Map<string, Session[]>;

/**
 * Each other machine's sessions as last heard of, so they stay listed while it
 * is off, also after the app restarts. `store` writes one machine's down, all
 * of them each time: a chat that works changes its row every second, so it
 * waits. The window that goes writes what was waiting.
 */
export class KeptSessions {
  private readonly rows = new Map<string, ByWorkspace>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly store: (envId: string, value: string) => void,
    private readonly wait = 15_000,
  ) {}

  load(envId: string, raw: string | null) {
    if (this.rows.has(envId)) return;
    const held: ByWorkspace = new Map();
    try {
      const parsed = JSON.parse(raw ?? "{}") as Record<string, unknown>;
      for (const [workspace, list] of Object.entries(parsed)) {
        if (Array.isArray(list)) held.set(workspace, list.filter(isSession));
      }
    } catch {
      // Unreadable: the machine's next answer fills it.
    }
    this.rows.set(envId, held);
  }

  of(envId: string, workspaceId: string): Session[] {
    return this.rows.get(envId)?.get(workspaceId) ?? [];
  }

  all(envId: string): Session[] {
    return [...(this.rows.get(envId)?.values() ?? [])].flat();
  }

  /** The machine's whole answer for one workspace. */
  put(envId: string, workspaceId: string, list: Session[]) {
    const held = this.rows.get(envId) ?? new Map<string, Session[]>();
    held.set(workspaceId, list);
    this.rows.set(envId, held);
    this.later(envId);
  }

  /** One made or changed. A workspace never listed waits for its list. */
  heard(envId: string, session: Session) {
    const list = this.rows.get(envId)?.get(session.workspaceId);
    if (!list) return;
    const known = list.some((row) => row.id === session.id);
    this.put(envId, session.workspaceId, known ? list.map((row) => (row.id === session.id ? session : row)) : [...list, session]);
  }

  remove(envId: string, ids: string[]) {
    const held = this.rows.get(envId);
    if (!held) return;
    const gone = new Set(ids);
    for (const [workspace, list] of held) {
      if (list.some((row) => gone.has(row.id))) this.put(envId, workspace, list.filter((row) => !gone.has(row.id)));
    }
  }

  forgetWorkspace(workspaceId: string) {
    for (const [envId, held] of this.rows) if (held.delete(workspaceId)) this.later(envId);
  }

  /** One workspace was joined into another: its sessions are of that one. */
  join(from: string, into: string) {
    for (const [envId, held] of this.rows) {
      const moved = held.get(from);
      if (!moved) continue;
      held.delete(from);
      const there = held.get(into) ?? [];
      const known = new Set(there.map((row) => row.id));
      this.put(envId, into, [...there, ...moved.flatMap((row) => (known.has(row.id) ? [] : [{ ...row, workspaceId: into }]))]);
    }
  }

  drop(envId: string) {
    clearTimeout(this.timers.get(envId));
    this.timers.delete(envId);
    this.rows.delete(envId);
  }

  /** Writes now what was waiting to be: the window is going. */
  flush() {
    for (const envId of [...this.timers.keys()]) this.write(envId);
  }

  private later(envId: string) {
    if (this.timers.has(envId)) return;
    this.timers.set(
      envId,
      setTimeout(() => this.write(envId), this.wait),
    );
  }

  private write(envId: string) {
    clearTimeout(this.timers.get(envId));
    this.timers.delete(envId);
    this.store(envId, JSON.stringify(Object.fromEntries(this.rows.get(envId) ?? [])));
  }
}

function isSession(value: unknown): value is Session {
  const row = value as Partial<Session> | null;
  return !!row && typeof row === "object" && typeof row.id === "string" && typeof row.workspaceId === "string";
}
