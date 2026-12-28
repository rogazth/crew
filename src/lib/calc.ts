import type { ChangeSet } from "@codemirror/state";
import type { Calculated, ToCalc } from "./calc.worker";
import type { SheetText } from "./sheetText";

/** A sheet whose formulas take longer than this is let go of: they say so, until it changes. */
const PATIENCE_MS = 5000;
const BUSY = "#BUSY!";

const keyOf = (row: number, column: number) => `${row}:${column}`;

/** What the formulas of a sheet come to, as they are asked for. Until one is known it shows what it was. */
export class Calc {
  private worker: Worker | null = null;
  private sheet: SheetText;
  private known = new Map<string, string>();
  private before = new Map<string, string>();
  private wanted = new Map<string, readonly [number, number]>();
  /** Each question, with the turn of the sheet it was about. */
  private readonly asked = new Map<number, { keys: string[]; turn: Map<string, string> }>();
  private readonly waiting: (() => void)[] = [];
  private patience: ReturnType<typeof setTimeout> | undefined;
  private last = 0;
  private busy = false;

  constructor(
    sheet: SheetText,
    private readonly onValues: () => void,
  ) {
    this.sheet = sheet;
  }

  /** Its text is another. `changes`: what makes that one of the last. */
  follow(sheet: SheetText, changes: ChangeSet) {
    this.sheet = sheet;
    if (this.known.size > 0) this.before = this.known;
    this.known = new Map();
    this.wanted.clear();
    this.busy = false;
    if (sheet.formulaRows.length === 0) this.stop();
    else if (this.worker) this.tell({ is: "change", changes: changes.toJSON() });
  }

  value(row: number, column: number): string {
    const key = keyOf(row, column);
    const known = this.known.get(key);
    if (known !== undefined) return known;
    if (this.busy) return BUSY;
    if (this.wanted.size === 0) queueMicrotask(() => this.ask());
    this.wanted.set(key, [row, column]);
    return this.before.get(key) ?? "";
  }

  /** Once all that was asked for is known. */
  async settled(): Promise<void> {
    this.ask();
    if (this.asked.size > 0) await new Promise<void>((done) => this.waiting.push(done));
  }

  end() {
    this.stop();
  }

  private tell(message: ToCalc) {
    this.worker!.postMessage(message);
  }

  private ask() {
    if (this.wanted.size === 0) return;
    if (!this.worker) {
      this.worker = new Worker(new URL("./calc.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = ({ data }: MessageEvent<Calculated>) => this.hear(data);
      this.worker.onerror = () => this.giveUp();
      this.tell({ is: "text", lines: this.sheet.doc.toString(), by: this.sheet.by });
    }
    const id = (this.last += 1);
    const cells = [...this.wanted.values()];
    this.asked.set(id, { keys: [...this.wanted.keys()], turn: this.known });
    this.wanted.clear();
    this.patience ??= setTimeout(() => this.giveUp(), PATIENCE_MS);
    this.tell({ is: "ask", id, cells });
  }

  private hear({ id, values }: Calculated) {
    const { keys, turn } = this.asked.get(id)!;
    this.asked.delete(id);
    clearTimeout(this.patience);
    this.patience = this.asked.size > 0 ? setTimeout(() => this.giveUp(), PATIENCE_MS) : undefined;
    keys.forEach((key, at) => turn.set(key, values[at]!));
    if (turn === this.known) this.onValues();
    this.settle();
  }

  private giveUp() {
    this.stop();
    this.busy = true;
    this.onValues();
  }

  private stop() {
    clearTimeout(this.patience);
    this.patience = undefined;
    this.worker?.terminate();
    this.worker = null;
    this.asked.clear();
    this.settle();
  }

  private settle() {
    if (this.asked.size > 0) return;
    for (const done of this.waiting.splice(0)) done();
  }
}
