import { create } from "zustand";
import { linkOf } from "../lib/client/registry";
import { cantLeave, LARGE, namesOf, type CarryAsk, type Carried, type Ready } from "../lib/carry";
import { isOff } from "../lib/envText";
import { fileKey } from "../lib/filePlace";
import { carryHost, filesHost, pathForFile } from "../lib/host";
import { PRETENDS } from "../lib/pretend";
import { readFile } from "../lib/readFile";
import { saveBytes } from "../lib/saveBytes";
import { awayText } from "./away";
import { isHere, machineName } from "./machines";
import * as acted from "./pretendFiles.pretend";
import type { TabSide } from "./tabs";
import { showToast } from "./toasts";

/** Whether what is carried can go out of the window. `none`: there is nothing around the window to give it to. */
type Standing = "none" | "coming" | "ready" | "cant";

/**
 * What the pointer carries. `off`: the side of the window it was picked up on. `away`: the system does, out of the window or back over it. `part`: how much of its copy is here, from 0 to 1.
 * `late`: that takes long enough to be said. `why`: what keeps it in.
 */
export type Carry = { things: readonly Carried[]; off: TabSide | null; away: boolean; standing: Standing; part: number; late: boolean; from: string; why: string | null };
const NOTHING: Carry = { things: [], off: null, away: false, standing: "none", part: 0, late: false, from: "", why: null };
export const useCarry = create<Carry>()(() => NOTHING);

/* What can be carried. */

const readers = new Map<string, (element: HTMLElement) => readonly Carried[]>();

/** Says what the `[data-carry=kind]` elements of a list are: all that are chosen, or that one. The answer ends it. */
export function carriedBy(kind: string, read: (element: HTMLElement) => readonly Carried[]): () => void {
  readers.set(kind, read);
  return () => {
    if (readers.get(kind) === read) readers.delete(kind);
  };
}

/** What an element wears that is one thing, and says it by itself. */
export const carries = (thing: Carried) => ({ "data-carry": "one", "data-carried": JSON.stringify(thing) });

export function thingsOf(element: HTMLElement): readonly Carried[] {
  const { carry, carried } = element.dataset;
  if (carry === "one") return carried ? [JSON.parse(carried) as Carried] : [];
  return readers.get(carry ?? "")?.(element) ?? [];
}

/* Having it ready to go out. */

/** Longer than this is said. */
const LATE_MS = 250;
/** One that was only pressed, or pointed at, is let go of after this. */
const UNUSED_MS = 10_000;

type Errand = { id: string; key: string; things: readonly Carried[]; far: readonly Carried[]; paths: string[]; now: Pick<Carry, "standing" | "part" | "late" | "from" | "why">; told: boolean; unused: ReturnType<typeof setTimeout> | undefined };
let errand: Errand | null = null;
/** The paths the system carries for us now. */
let gone: ReadonlySet<string> = new Set();

const keyOf = (things: readonly Carried[]) => things.map(fileKey).join("\n");
const ofMachines = (things: readonly Carried[]) => [...new Set(things.map(({ envId }) => machineName(envId)))].join(" and ");

function say(one: Errand, now: Partial<Errand["now"]>) {
  one.now = { ...one.now, ...now };
  if (errand === one && useCarry.getState().things === one.things) useCarry.setState(one.now);
}

const PROBLEM: Record<Extract<Ready, { problem: string }>["problem"], (one: Errand) => string> = {
  large: () => LARGE,
  gone: ({ things }) => (things.length === 1 ? `${things[0]!.name} could not be read on ${ofMachines(things)}` : `Some of them could not be read on ${ofMachines(things)}`),
  away: ({ far }) => `${ofMachines(far)} does not answer`,
  disk: () => "It could not be written on this computer",
};

async function asked(id: string, things: readonly Carried[]): Promise<{ ask: CarryAsk; far: Carried[] }> {
  const here = new Map(await Promise.all([...new Set(things.map(({ envId }) => envId))].map(async (envId) => [envId, await isHere(envId)] as const)));
  return { ask: { id, files: things.map(({ envId, path, name }) => ({ envId, path, name, here: here.get(envId)! })) }, far: things.filter(({ envId }) => !here.get(envId)) };
}

/** Starts to have them ready before anybody pulls them: at the press, or once the pointer rests on one that is small. */
export function getReady(things: readonly Carried[]) {
  const host = carryHost();
  const key = keyOf(things);
  if (!host || things.length === 0 || useCarry.getState().things.length > 0) return;
  if (errand?.key === key && errand.now.standing !== "cant") return keep(errand);
  forget();
  const one: Errand = { id: crypto.randomUUID(), key, things, far: [], paths: [], now: { standing: "coming", part: 0, late: false, from: "", why: null }, told: false, unused: undefined };
  errand = one;
  keep(one);
  void run(one);
}

function keep(one: Errand) {
  clearTimeout(one.unused);
  one.unused = setTimeout(() => errand === one && useCarry.getState().things !== one.things && forget(), UNUSED_MS);
}

async function run(one: Errand) {
  const host = carryHost()!;
  const { ask, far } = await asked(one.id, one.things);
  one.far = far;
  const where = ofMachines(far);
  const off = far.find(({ envId }) => isOff(linkOf(envId) ?? { status: "offline", mismatch: false }));
  const why = far.length === 0 ? null : (cantLeave(far, where) ?? (off ? awayText(off.envId) : null));
  if (why) return end(one, { standing: "cant", why });
  if (errand !== one && !one.told) return;
  const late = setTimeout(() => say(one, { late: true, from: where }), LATE_MS);
  const stop = host.onProgress(({ id, got, of }) => id === one.id && say(one, { part: of > 0 ? got / of : 1 }));
  const ready = await host.ready(ask).catch((): Ready => ({ problem: "disk" }));
  clearTimeout(late);
  stop();
  if ("problem" in ready) return end(one, { standing: "cant", late: false, why: PROBLEM[ready.problem](one) });
  one.paths = ready.paths;
  end(one, { standing: "ready", late: false, part: 1 });
}

function end(one: Errand, now: Partial<Errand["now"]>) {
  say(one, now);
  if (one.told) tell(one);
}

function forget() {
  if (!errand) return;
  clearTimeout(errand.unused);
  if (!errand.told) carryHost()?.stop(errand.id);
  errand = null;
}

/* Carrying it. */

export function pickUp(things: readonly Carried[], off: TabSide | null) {
  settleAway();
  getReady(things);
  if (errand) errand.things = things;
  useCarry.setState({ ...NOTHING, things, off, ...errand?.now });
}

/** Gives it to the system, once it is all here: another app can take it from then on. */
export async function handOver() {
  const one = errand;
  if (one?.now.standing !== "ready") return;
  errand = null;
  clearTimeout(one.unused);
  gone = new Set(one.paths);
  useCarry.setState({ away: true });
  if (await carryHost()!.start(one.id)) return;
  // The button went up meanwhile.
  settleAway();
  tell(one);
}

/** It is over: it was let go here, or given up. */
export function putDown() {
  forget();
  useCarry.setState(NOTHING);
}

/** It was let go out of the window before the system could have it: its copy goes on, and is told of. */
export function letGoOutside() {
  const one = errand;
  errand = null;
  useCarry.setState(NOTHING);
  if (!one) return;
  clearTimeout(one.unused);
  one.told = true;
  if (one.now.standing !== "coming") return tell(one);
  showToast({ title: `Getting ${namesOf(one.things)} from ${ofMachines(one.things)}`, about: `carry:${one.id}` });
}

function tell({ id, things, paths, now }: Errand) {
  carryHost()?.stop(id);
  const name = namesOf(things);
  const about = `carry:${id}`;
  if (now.standing === "ready") return showToast({ title: `${name} ${things.length === 1 ? "is" : "are"} on this computer now`, about, action: { label: "Show", run: () => void filesHost()?.reveal(paths[0]!) } });
  showToast({ title: name, text: now.why ?? "", about, failed: now.why !== LARGE, waits: true, ...(now.why === LARGE && { action: { label: "Download", run: () => void download(things) } }) });
}

/** Copies them to Downloads, however large. */
export async function download(things: readonly Carried[]) {
  // What the window only has, its main can't copy: it is saved from here.
  if (PRETENDS && (await Promise.all(things.map((one) => acted.holds(one.envId, one.path)))).every(Boolean)) {
    for (const one of things) saveBytes(await readFile(one.path, one.envId), one.name);
    return;
  }
  const id = crypto.randomUUID();
  const about = `carry:${id}`;
  const name = namesOf(things);
  const { ask, far } = await asked(id, things);
  if (far.length > 0) showToast({ title: `Getting ${name} from ${ofMachines(far)}`, about });
  const saved = await carryHost()!.save(ask).catch((): Ready => ({ problem: "disk" }));
  if ("problem" in saved) return showToast({ title: name, text: PROBLEM[saved.problem]({ things, far: things } as Errand), about, failed: true, waits: true });
  showToast({ title: `${name} ${things.length === 1 ? "is" : "are"} in Downloads`, about, action: { label: "Show", run: () => void filesHost()?.reveal(saved.paths[0]!) } });
}

/* Back over the window, where the browser says only that there are some files. */

/** Whether files that come from outside are the ones that went out. `brought`: what they were, once let go. */
export function isBack(brought?: { files: readonly File[]; folders: readonly File[] }): boolean {
  if (!useCarry.getState().away) return false;
  return !brought || [...brought.files, ...brought.folders].every((file) => gone.has(pathForFile(file)));
}

/** The system carries it no more: the pointer is seen with no button down, or it was let go here. */
export function settleAway() {
  if (!useCarry.getState().away) return;
  gone = new Set();
  useCarry.setState(NOTHING);
}
