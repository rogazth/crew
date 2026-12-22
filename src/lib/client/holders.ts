import type { CentralStatus, Workspace } from "../protocol";
import { LOCAL } from "./route";

/**
 * Which machines have each workspace, and which one of them each question goes
 * to. A workspace is the same on every machine that shares Central's list, so
 * one id can be on several: what belongs to a session goes to the session's
 * machine, what everyone shares to Central, and folders to the active one.
 */
export class Holders {
  /** Each machine's workspaces, this Mac's first. */
  private readonly rows = new Map<string, Map<string, Workspace>>([[LOCAL, new Map()]]);
  /** The machine of what each workspace has on screen. */
  private readonly shown = new Map<string, string>();
  /** What each machine last said of the list it shares. */
  private readonly shared = new Map<string, CentralStatus>();
  /** The id each machine gives itself, by the window's id for it. */
  private readonly nodes = new Map<string, string>();
  /** Deleted from here: a machine that hasn't heard yet still lists them. */
  private readonly gone = new Set<string>();
  /** The machine last picked by hand to start each workspace's sessions on. */
  private readonly picked = new Map<string, string>();

  constructor(
    private readonly online: (envId: string) => boolean,
    /** Nothing can be done there: not the same as not answering yet. */
    private readonly off: (envId: string) => boolean = (envId) => !online(envId),
  ) {}

  put(envId: string, list: Workspace[]) {
    this.rows.set(envId, new Map(list.flatMap((row) => (this.gone.has(row.id) ? [] : [[row.id, row]]))));
  }

  add(envId: string, row: Workspace) {
    const held = this.rows.get(envId) ?? new Map<string, Workspace>();
    held.set(row.id, row);
    this.rows.set(envId, held);
  }

  list(envId: string): Workspace[] {
    return [...(this.rows.get(envId)?.values() ?? [])];
  }

  /** The machine left the address book. */
  drop(envId: string) {
    this.rows.delete(envId);
    this.shared.delete(envId);
    this.nodes.delete(envId);
    for (const [id, env] of this.shown) if (env === envId) this.shown.delete(id);
  }

  /** The workspace was deleted: no machine's late answer brings it back. */
  forget(workspaceId: string) {
    this.gone.add(workspaceId);
    this.shown.delete(workspaceId);
    this.picked.delete(workspaceId);
  }

  /** `from` is `into` now: where its sessions were picked to start stays, unless `into` has its own. */
  join(from: string, into: string) {
    const picked = this.picked.get(from);
    this.forget(from);
    if (picked && !this.picked.has(into)) this.picked.set(into, picked);
  }

  setNode(envId: string, node: string | null) {
    if (node) this.nodes.set(envId, node);
    else this.nodes.delete(envId);
  }

  node(envId: string): string | null {
    return this.nodes.get(envId) ?? null;
  }

  /** The window's id for the machine that calls itself `node`. */
  envOfNode(node: string): string | null {
    for (const [env, id] of this.nodes) if (id === node) return env;
    return null;
  }

  setShared(envId: string, status: CentralStatus | null) {
    if (status) this.shared.set(envId, status);
    else this.shared.delete(envId);
  }

  sharedBy(envId: string): CentralStatus | null {
    return this.shared.get(envId) ?? null;
  }

  knows(workspaceId: string): boolean {
    return this.envs(workspaceId).length > 0;
  }

  /** The machines that list it, this Mac first. */
  envs(workspaceId: string): string[] {
    if (this.gone.has(workspaceId)) return [];
    return [...this.rows].flatMap(([env, rows]) => (rows.has(workspaceId) && !this.outdated(env, workspaceId) ? [env] : []));
  }

  /** A machine that is off still has a workspace this Mac's copy of the shared list says was deleted. */
  private outdated(envId: string, workspaceId: string): boolean {
    if (envId === LOCAL || this.online(envId) || this.rows.get(LOCAL)?.has(workspaceId)) return false;
    const node = this.nodes.get(envId);
    const mine = this.shared.get(LOCAL);
    return !!mine?.central && mine.machines.some((machine) => machine.node === node);
  }

  rowOn(workspaceId: string, envId: string): Workspace | null {
    return this.rows.get(envId)?.get(workspaceId) ?? null;
  }

  /**
   * Where it is worked on with nothing on screen to say: this Mac when it has
   * its folder here, or when no machine does; else the machine that has it.
   */
  defaultEnv(workspaceId: string): string {
    const envs = this.envs(workspaceId);
    const ready = envs.filter((env) => this.rowOn(workspaceId, env)?.path);
    if (ready.includes(LOCAL)) return LOCAL;
    return ready.find(this.online) ?? ready[0] ?? envs[0] ?? LOCAL;
  }

  /** A machine was picked by hand for the workspace's next sessions. True when the active one moved. */
  pick(workspaceId: string, envId: string): boolean {
    const before = this.activeEnv(workspaceId);
    this.picked.set(workspaceId, envId);
    return this.activeEnv(workspaceId) !== before;
  }

  /**
   * Where a new session starts: on the machine picked last. While that one is
   * off, on this Mac, `away` naming it, and the pick stays. With no pick, on
   * this Mac if the workspace has its folder here, else on a machine that is on
   * and has it, else on this Mac, to be set up.
   */
  start(workspaceId: string): { env: string; away: string | null } {
    const envs = this.envs(workspaceId);
    const picked = this.picked.get(workspaceId);
    const away = picked && picked !== LOCAL && this.rows.has(picked) && this.off(picked) ? picked : null;
    if (picked && !away && envs.includes(picked)) return { env: picked, away: null };
    if (away && envs.includes(LOCAL)) return { env: LOCAL, away };
    const on = envs.filter((env) => env === LOCAL || !this.off(env));
    const first = (list: string[]) => list.find(this.online) ?? list[0];
    const ready = on.filter((env) => this.rowOn(workspaceId, env)?.path);
    const env =
      (ready.includes(LOCAL) ? LOCAL : first(ready)) ??
      (on.includes(LOCAL) ? LOCAL : first(on)) ??
      envs[0] ??
      LOCAL;
    return { env, away };
  }

  /** The workspace's active machine, for its folders, commands and new sessions. The only place that decides it. */
  activeEnv(workspaceId: string): string {
    const shown = this.shown.get(workspaceId);
    return shown && this.rowOn(workspaceId, shown) ? shown : this.start(workspaceId).env;
  }

  /** What `workspaceId` has on screen is on this machine; null when nothing on screen says. True when it moved. */
  show(workspaceId: string, envId: string | null): boolean {
    const before = this.activeEnv(workspaceId);
    if (envId) this.shown.set(workspaceId, envId);
    else this.shown.delete(workspaceId);
    return this.activeEnv(workspaceId) !== before;
  }

  /**
   * Who keeps what every machine shares of it (its name, description and
   * rules, and its deletion). With Central off, a machine that follows it:
   * that one answers what it has, and says why it can't change it.
   */
  sharedEnv(workspaceId: string): string {
    const envs = this.envs(workspaceId);
    for (const env of envs) {
      const keeper = this.keeperOf(env);
      if (keeper) return this.online(keeper) ? keeper : env;
    }
    return envs.includes(LOCAL) ? LOCAL : this.defaultEnv(workspaceId);
  }

  /** The machine keeping the list `envId` shares; null when its workspaces are its own, or the window has no link to it. */
  keeperOf(envId: string): string | null {
    const central = this.shared.get(envId)?.central;
    return central ? this.envOfNode(central.node) : null;
  }

  /** One row per workspace, whichever machines have it. Home is this Mac's: one of a machine that shares no list with it is left out. */
  merged(): Workspace[] {
    const home = this.list(LOCAL).find((row) => row.home)?.id;
    const seen = new Set<string>();
    const out: Workspace[] = [];
    for (const rows of this.rows.values()) {
      for (const { id, home: isHome } of rows.values()) {
        if (seen.has(id) || !this.knows(id) || (isHome && id !== home)) continue;
        seen.add(id);
        const row = this.rowFor(id, this.defaultEnv(id));
        if (row) out.push(row);
      }
    }
    return out;
  }

  /** The workspace as `envId` has it, by the name every machine shares. */
  rowFor(workspaceId: string, envId: string): Workspace | null {
    const row = this.rowOn(workspaceId, envId);
    if (!row) return null;
    const name = this.rowOn(workspaceId, this.sharedEnv(workspaceId))?.name ?? row.name;
    return name === row.name ? row : { ...row, name };
  }
}
