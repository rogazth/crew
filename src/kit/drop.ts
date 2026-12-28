import { nameOfType } from "../lib/heldKinds";
import "./drop.css";
import type { DropArt } from "./DropHere";
import { drawOver, sayThere } from "./dropOver";
import { scrollAtEdge } from "./edge";

/** What is held over the window: things of the app, or some from outside. Until those are let go, the browser says only how many, and the type of each: none for a folder, nor for a file it does not know. */
export type Load = { is: "own" } | { is: "outside"; count: number; types: readonly string[] };

/** What came from outside, once let go. A folder is told from a file. */
/** `trees`: the way into each folder, where the browser gives one. */
export type Brought = { files: File[]; folders: File[]; trees?: FileSystemDirectoryEntry[] };

/**
 * What a zone does with it. `into`: that spot lights, among others, and `says` is by the pointer where the light is not enough. `all`: the
 * whole place is drawn over, with `says` in its middle, and `art` over it: outside files are drawn by their types unless it says something else.
 * `refuses`: why it can't be, said the same way as it would be taken.
 */
export type Take =
  | { as: "into"; spot?: Element | null; says?: string }
  | { as: "all"; spot?: Element | null; says: string; art?: DropArt }
  | { refuses: string; as?: "all"; spot?: Element | null; art?: DropArt }
  | null;

export type Zone = {
  /** Null: it is not for this one, and the one around it is asked. `at`: what is under the pointer. */
  takes?: (load: Load, at: Element) => Take;
  /** What opens by itself once it was waited on. */
  spring?: (at: Element) => { on: HTMLElement; open: () => void } | null;
  /** It may answer where it lands, once that is drawn. `refuse`: what it was is known only now, and it can't be taken: why is said there. */
  drop?: (load: Load, at: Element, brought: Brought | null, refuse: (why: string) => void) => void | (() => Element | null);
  /** What scrolls when held near its ends. */
  scrolls?: () => { box: HTMLElement; axis: "x" | "y" } | null;
};

/** Held this long on what opens, it opens: it blinks first. */
const SPRING_MS = 600;
const BLINK_MS = 160;

const zones = new Map<Element, Zone>();
let isOwn: (brought?: Brought) => boolean = () => false;

/** Whether what comes from outside is the app's own, back again. Asked once more with what it was, when it is let go. */
export const knowOwn = (is: (brought?: Brought) => boolean) => void (isOwn = is);

type Hold = { load: Load; at: Element; x: number; y: number; zone: Zone | null; take: Take };
let hold: Hold | null = null;
let lit: HTMLElement | null = null;
let waits: { on: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;
let said: HTMLElement | null = null;
let frame = 0;
let then = 0;

function* around(at: Element | null): Iterable<[Element, Zone]> {
  for (let element = at; element; element = element.parentElement) {
    const zone = zones.get(element);
    if (zone) yield [element, zone];
  }
}

/** `into`: whether it is one among others, which lights; a whole place is drawn over. */
function light(element: HTMLElement | null, into = false) {
  if (lit && lit !== element) delete lit.dataset.drop;
  lit = element;
  if (lit) lit.dataset.drop = into ? "into" : "all";
}

const artOf = (load: Load, art?: DropArt): DropArt => art ?? { files: load.is === "outside" ? load.types.map(nameOfType) : [] };
export const isNo = (take: Take): take is Take & { refuses: string } => take !== null && "refuses" in take;

/** What is let go of here is answered by it, and one that opens by itself starts to wait. */
function look(load: Load, at: Element | null, x: number, y: number): Take {
  let [zone, take, spot]: [Zone | null, Take, Element | null] = [null, null, null];
  let opens: ReturnType<NonNullable<Zone["spring"]>> = null;
  for (const [element, one] of around(at)) {
    opens ??= one.spring?.(at!) ?? null;
    take = one.takes?.(load, at!) ?? null;
    if (!take) continue;
    zone = one;
    const near = at!.closest("[data-spot]");
    spot = take.spot ?? (take.as !== "all" && near && element.contains(near) ? near : element);
    break;
  }
  const place = spot as HTMLElement | null;
  light(take && !isNo(take) ? place : null, take?.as === "into");
  if (take?.as === "all") drawOver(place, { art: artOf(load, take.art), says: isNo(take) ? take.refuses : take.says, no: isNo(take) });
  else drawOver(null, null);
  wait(opens);
  hold = at ? { load, at, x, y, zone, take } : null;
  if (hold && !frame) {
    then = performance.now();
    frame = requestAnimationFrame(scroll);
  }
  return take;
}

function wait(opens: { on: HTMLElement; open: () => void } | null) {
  if (waits?.on === opens?.on) return;
  if (waits) {
    clearTimeout(waits.timer);
    delete waits.on.dataset.springs;
  }
  waits = null;
  if (!opens) return;
  const { on, open } = opens;
  const timer = setTimeout(() => {
    on.dataset.springs = "";
    if (waits) waits.timer = setTimeout(() => (delete on.dataset.springs, open(), again()), BLINK_MS);
  }, SPRING_MS - BLINK_MS);
  waits = { on, timer };
}

/** What is under a pointer that is still may be something else now. */
function again() {
  if (hold && hold.load.is === "own") look(hold.load, document.elementFromPoint(hold.x, hold.y), hold.x, hold.y);
}

/** On each frame, not on each move: what is under a pointer that is still scrolls too. */
function scroll(now: number) {
  frame = hold ? requestAnimationFrame(scroll) : 0;
  if (!hold) return;
  const ms = now - then;
  then = now;
  for (const [, zone] of around(hold.at)) {
    const box = zone.scrolls?.();
    if (!box) continue;
    if (scrollAtEdge(box.box, box.axis, box.axis === "x" ? hold.x : hold.y, ms)) again();
    break;
  }
}

function leave() {
  clearTimeout(leaving);
  hold = null;
  light(null);
  drawOver(null, null);
  wait(null);
  say(null);
}

/** Lets go of it here. Where it lands, if somebody took it: what it lit, until there is better. */
function drop(brought: Brought | null): (() => Element | null) | null {
  const { zone, take, load, at } = hold ?? {};
  const on = lit;
  leave();
  if (!zone?.drop || !take || isNo(take)) return null;
  const lands = zone.drop(load!, at!, brought, (why) => sayThere(on!, { art: brought?.folders.length ? "folder" : artOf(load!), says: why, no: true }));
  return () => lands?.() ?? on ?? at!;
}

/** For what the pointer carries. */
export const drag = {
  over: (x: number, y: number): Take => look({ is: "own" }, document.elementFromPoint(x, y), x, y),
  drop: () => drop(null),
  leave,
  /** By the pointer, for what is drawn by somebody else. */
  say: (words: string | null, x: number, y: number) => say(words ? { as: "into", says: words } : null, x, y),
};

/** What is said by the pointer, of what comes from outside: the system draws that one, and it can't be written on. */
function say(take: Take, x = 0, y = 0) {
  // Over a whole place it is in the middle of it.
  const words = !take || take.as === "all" ? null : isNo(take) ? take.refuses : take.says;
  if (!words) {
    said?.remove();
    said = null;
    return;
  }
  said ??= document.body.appendChild(Object.assign(document.createElement("div"), { className: "drop-says" }));
  said.role = "status";
  said.textContent = words;
  said.style.transform = `translate(${Math.max(8, Math.min(x + 14, innerWidth - said.offsetWidth - 8))}px, ${Math.max(8, Math.min(y + 22, innerHeight - said.offsetHeight - 8))}px)`;
}

/** Words are under it too. */
const under = ({ target }: DragEvent): Element | null => (target instanceof Element ? target : ((target as Node | null)?.parentElement ?? null));
const filesIn = ({ dataTransfer }: DragEvent) => (dataTransfer?.types.includes("Files") ? dataTransfer : null);

function loadOf({ items }: DataTransfer): Load {
  if (isOwn()) return { is: "own" };
  const held = [...items].filter(({ kind }) => kind === "file");
  return { is: "outside", count: held.length, types: held.map(({ type }) => type) };
}

/** Read as it is let go: the browser empties it as soon as anything waits. */
function broughtBy({ items, files }: DataTransfer): Brought {
  const brought: Required<Brought> = { files: [], folders: [], trees: [] };
  for (const item of items) {
    const file = item.kind === "file" ? item.getAsFile() : null;
    if (!file) continue;
    const entry = item.webkitGetAsEntry();
    brought[entry?.isDirectory ? "folders" : "files"].push(file);
    if (entry?.isDirectory) brought.trees.push(entry as FileSystemDirectoryEntry);
  }
  return brought.files.length + brought.folders.length > 0 ? brought : { files: [...files], folders: [] };
}

/** From one thing to the next the browser may say that it left. */
const LEAVES_MS = 60;
let leaving: ReturnType<typeof setTimeout> | undefined;

function held(event: DragEvent) {
  const transfer = filesIn(event);
  // Somebody else has it already, as an editor its own text.
  if (!transfer || event.defaultPrevented) return;
  clearTimeout(leaving);
  // Without this the window would open the file.
  event.preventDefault();
  const take = look(loadOf(transfer), under(event), event.clientX, event.clientY);
  transfer.dropEffect = take && !isNo(take) ? "copy" : "none";
  say(take, event.clientX, event.clientY);
}

function dropped(event: DragEvent) {
  const transfer = filesIn(event);
  // One that has it already says so. A field that only keeps out of the way does too, and then it is whoever was shown to take it.
  if (!transfer || (event.defaultPrevented && !hold?.take)) return leave();
  event.preventDefault();
  const brought = broughtBy(transfer);
  // It may be asked for the first time here, and whose it was is known only now.
  const types = [...brought.files.map(({ type }) => type), ...brought.folders.map(() => "")];
  look(isOwn(brought) ? { is: "own" } : { is: "outside", count: types.length, types }, under(event), event.clientX, event.clientY);
  drop(brought);
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("dragenter", held);
  window.addEventListener("dragover", held);
  window.addEventListener("dragleave", (event) => {
    // Given up with Escape it has no files any more.
    if (event.relatedTarget) return;
    clearTimeout(leaving);
    leaving = setTimeout(leave, LEAVES_MS);
  });
  window.addEventListener("drop", dropped);
  // The pointer is the window's again: whatever was held is not any more, whoever forgot to say so.
  window.addEventListener("pointermove", () => hold?.load.is === "outside" && leave(), true);
}

/** Makes a place of `element` where things are let go. The innermost that takes them does. What it answers ends it. */
export function dropZone(element: Element, zone: Zone): () => void {
  listen();
  zones.set(element, zone);
  return () => {
    if (zones.get(element) !== zone) return;
    zones.delete(element);
    if (hold?.zone === zone) leave();
  };
}
