/**
 * The clipboard is the person's, whoever has a page. Chromium asks nobody before a page copies, and a page can take off whatever listens
 * inside it. So it is looked at from here: each copy says which frame it came from, and one by a page an agent has, or that an agent left
 * a script in, with no press of the person's in it, is undone at once.
 */

import { clipboard, ClipboardItem } from "electron";

/** How often it is looked at while there is such a page. */
const LOOK_MS = 100;
/**
 * Each look asks what kinds of thing are there. What they are is read this seldom while the kinds stay: it is another app's to give, and on
 * X11 one that quits as it gives leaves Chromium waiting for good, for this and for every paste after.
 */
const TEXT_MS = 500;
/** And a picture, whose kinds say nothing of whether it is another. */
const PICTURE_MS = 2000;
/** What is on the clipboard may be another app's to give, and that one may not answer. Nothing waits for it longer. */
const ANSWER_MS = 1000;

const raw = (format: string) => `electron application/osclipboard;format="${format}"`;
/** What Chromium writes beside a copy, for itself: the frame it is of. By system. */
const FRAME = ["chromium/x-internal-source-rfh-token", "org.chromium.internal.source-rfh-token"].map(raw);
/** What Chromium writes for itself, and what X11 asks its owner to do rather than to give: one of those deletes what is there. */
const isNoData = (type: string) => /chromium|format="(?:TARGETS|TIMESTAMP|MULTIPLE|SAVE_TARGETS|INCR|DELETE)"/i.test(type);

type Kept = Record<string, Blob>;

/** The frame's name for itself (`WebFrameMain.frameToken`), out of what is written: a length and a process, then two numbers of eight bytes, each from its last. */
export function frameIn(bytes: Uint8Array): string | null {
  if (bytes.length < 24) return null;
  const part = (from: number) => Buffer.from(bytes.slice(from, from + 8)).reverse().toString("hex");
  return `${part(8)}${part(16)}`.toUpperCase();
}

export function guardClipboard(isAgents: (frameToken: string) => boolean) {
  let kept: Kept | null = null;
  let seen = "";
  let whole = 0;
  let read = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let looking: Promise<void> = Promise.resolve();
  let waiting = 0;

  const typesOf = (item: ClipboardItem | undefined) => (item?.types ?? []).filter((type) => !isNoData(type)).join();
  const keep = async (item: ClipboardItem | undefined, text: string) => {
    const next: Kept = {};
    for (const type of item?.types ?? []) {
      if (isNoData(type)) continue;
      const data = await item!.getType(type).catch(() => null);
      if (data instanceof Blob) next[type] = data;
    }
    // An agent's copy came in while this was read, and what was read may be of that one.
    if (await isTaken()) return putBack();
    kept = next;
    seen = `${typesOf(item)}\n${text}`;
    whole = Date.now();
  };
  const putBack = async () => {
    if (!kept || Object.keys(kept).length === 0) return clipboard.clear();
    await clipboard.write([new ClipboardItem(kept)]).catch(async () => {
      // What only the system knows how to write is left out.
      const known = Object.entries(kept!).filter(([type]) => !type.startsWith("electron "));
      await clipboard.write([new ClipboardItem(Object.fromEntries(known))]);
    });
  };
  /** Whether what is there now was copied by one of the agents' pages. */
  const isTaken = async (item?: ClipboardItem): Promise<boolean> => {
    item ??= (await clipboard.read())[0];
    const mark = item?.types.find((type) => FRAME.includes(type));
    const frame = mark && frameIn(new Uint8Array(await ((await item!.getType(mark)) as Blob).arrayBuffer()));
    return Boolean(frame && isAgents(frame));
  };
  const look = async (now: boolean) => {
    const [item] = await clipboard.read();
    if (await isTaken(item)) return putBack();
    const types = typesOf(item);
    if (!now && kept !== null && seen.startsWith(`${types}\n`) && Date.now() - read < TEXT_MS) return;
    const text = await clipboard.readText();
    read = Date.now();
    if (kept === null || `${types}\n${text}` !== seen || (types.includes("image/") && read - whole > PICTURE_MS)) await keep(item, text);
  };
  const soon = (now = true) => {
    waiting++;
    return (looking = looking.then(() => Promise.race([look(now), new Promise<void>((resolve) => setTimeout(resolve, ANSWER_MS))])).then(() => void waiting--, () => void waiting--));
  };

  return {
    /** Whether there is a page to look after. What is there as it starts is the person's. */
    watch: (on: boolean) => {
      if (on === (timer !== undefined)) return;
      clearInterval(timer);
      timer = on ? setInterval(() => void (waiting === 0 && soon(false)), LOOK_MS) : undefined;
      if (on) void soon();
      // One that was let go as it copied.
      else void soon().then(() => (kept = null));
    },
    /** Now, and not at the next look: an agent did something, or is about to. */
    look: () => soon(),
  };
}
