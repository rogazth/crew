import { client } from "../lib/client";
import { EnvDown, onConnected, workspaceOn } from "../lib/client/registry";
import { failureText } from "../lib/failure";
import type { Workspace } from "../lib/protocol";
import { Feed } from "../lib/terminalFeed";
import { cleanStart, type Grid } from "../lib/terminalModes";
import { shellIn } from "../lib/terminalShell";
import { together, type Typed, type Unsent } from "../lib/terminalTyped";
import { wire, type Found, type Wire } from "../lib/terminalWire";
import { machineName } from "./machines";
import { keepTerminal, keptOf, placeOf, setLeaving, setStage, stageOf, terminalEnded, terminalFor, type KeptTerminal } from "./terminals";

/** Where a terminal is drawn. */
export type Screen = {
  /** `old`: printed before this window looked, so nobody waits for an answer to it. */
  write: (bytes: Uint8Array, old: boolean, done: () => void) => void;
  /** All that was printed before is on it. */
  caughtUp: () => void;
  /** What comes next does not follow what is on it: a part is gone. `modes`: how the programs had it. */
  cut: (modes: string) => void;
  /** Another shell starts on it. */
  startOver: () => void;
  /** What was typed and is not with its machine. */
  unsent: (what: Unsent) => void;
};

type Look = { grid: Grid; dark: boolean };

/** A terminal at work: its shell on its machine, and what it prints on its way to the screen. */
export class TerminalRun {
  private readonly wire: Wire;
  private readonly feed: Feed;
  /** Up to there of all it printed is old. */
  private old = 0;
  private at = 0;
  /** What was cut is let go up to where it can be read. */
  private cutting = false;
  private opened = false;
  private early: Typed[] | null = [];
  private readonly offs: (() => void)[] = [];
  private readonly first: KeptTerminal;

  constructor(
    private readonly id: string,
    workspaceId: string,
    private readonly screen: Screen,
    private look: Look,
  ) {
    const kept = (this.first = terminalFor(workspaceId, id));
    this.feed = new Feed(this.parse, (read) => this.wire.ack(read));
    this.wire = wire(placeOf(id, kept), {
      from: ({ start, old, cut }) => {
        this.feed.restart(start);
        this.at = start;
        this.old = old;
        this.cutting = cut;
        if (cut) screen.cut(start === old ? "" : this.kept.modes);
        if (start >= old) screen.caughtUp();
      },
      bytes: (bytes) => this.feed.push(bytes),
      lost: (found) => this.over(found),
      // The connection was lost as it opened, and with it the answer that it was up.
      back: () => void (stageOf(this.id)?.is === "opening" && this.up()),
      unsent: (what) => screen.unsent(what),
    });
    this.offs.push(onConnected((envId) => envId === kept.envId && stageOf(id)?.is === "away" && void this.open()));
  }

  private get kept() {
    return keptOf(this.id) ?? this.first;
  }

  private parse = (bytes: Uint8Array, done: () => void) => {
    const old = this.at < this.old;
    this.at += bytes.length;
    let clean = bytes;
    if (this.cutting) {
      const from = cleanStart(bytes);
      clean = from < 0 ? bytes.subarray(bytes.length) : bytes.subarray(from);
      this.cutting = from < 0;
    }
    const caught = old && this.at >= this.old;
    this.screen.write(clean, old, () => {
      if (caught) this.screen.caughtUp();
      done();
    });
  };

  /** Goes back to the shell it had, or starts one. */
  async open() {
    if (this.opened) return;
    this.opened = true;
    setStage(this.id, { is: "opening" });
    try {
      if (!this.kept.up) return await this.start();
      const found = await this.wire.attach(this.look.grid);
      if (found?.is === "up") {
        this.up();
        this.wire.resize(this.look.grid.cols, this.look.grid.rows);
      } else if (found) this.over(found);
    } catch (failure) {
      this.failed(failure);
    }
  }

  /** Another shell where the last one was. */
  async again() {
    const is = stageOf(this.id)?.is;
    if (is === "opening" || is === "making" || is === "up") return;
    this.opened = true;
    this.screen.startOver();
    this.early = [];
    setStage(this.id, { is: "opening" });
    await this.start().catch((failure: unknown) => this.failed(failure));
  }

  private async start() {
    const { envId, workspaceId } = this.kept;
    setLeaving(this.id, false);
    const folder = this.kept.folder || (await this.makeFolder(workspaceId, envId));
    const command = await shellIn(folder, envId);
    const { grid, dark } = this.look;
    keepTerminal(this.id, { folder, grid, up: true, pid: null, modes: "" });
    try {
      const found = await this.wire.spawn({ workspaceId, cwd: folder, command, ...grid, dark, reuse: false });
      if (found?.is === "up") this.up();
      // It changed size while it started.
      if (this.look.grid !== grid) this.wire.resize(this.look.grid.cols, this.look.grid.rows);
    } catch (failure) {
      keepTerminal(this.id, { up: false });
      throw failure;
    }
  }

  /** A machine that has never worked in the workspace has no folder of it. */
  private async makeFolder(id: string, envId: string): Promise<string> {
    const there = workspaceOn(id, envId)?.path;
    if (there) return there;
    setStage(this.id, { is: "making" });
    const { path } = await client.request<Workspace>("workspace_prepare", { id }, envId);
    if (!path) throw new Error(`Crew couldn’t get this workspace ready on ${machineName(envId)}.`);
    return path;
  }

  private over(found: Exclude<Found, { is: "up" }>) {
    if (found.is === "ended") return terminalEnded(this.id, found.code);
    keepTerminal(this.id, { up: false, pid: null, modes: "" });
    setStage(this.id, { is: "gone" });
  }

  private failed(failure: unknown) {
    this.opened = false;
    if (failure instanceof EnvDown) return setStage(this.id, { is: "away" });
    this.early = [];
    setStage(this.id, { is: "failed", problem: failureText(failure) });
  }

  /** What is typed before the shell is up goes to it once it is: all of it, or none, never the end of a line alone. */
  type(piece: Typed) {
    if (this.early) this.early.push(piece);
    else this.wire.write(piece);
  }

  private up() {
    setStage(this.id, { is: "up" });
    const typed = this.early ?? [];
    this.early = null;
    if (typed.length > 0) this.wire.write(together(typed));
  }

  show(shown: boolean) {
    this.feed.show(shown);
  }

  resize(look: Look) {
    const { cols, rows } = this.look.grid;
    this.look = look;
    if (cols === look.grid.cols && rows === look.grid.rows) return;
    keepTerminal(this.id, { grid: look.grid });
    if (stageOf(this.id)?.is === "up") this.wire.resize(look.grid.cols, look.grid.rows);
  }

  close() {
    for (const off of this.offs) off();
    this.wire.close();
    this.feed.close();
  }
}
