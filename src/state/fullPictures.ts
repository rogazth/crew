import { create } from "zustand";
import { onConnected } from "../lib/client/registry";
import { pictureType } from "../lib/pictures";
import { readFile } from "../lib/readFile";
import { svgSize } from "../lib/smallPicture";
import type { Shown } from "./viewer";

export type Full = { url: string; bytes: Blob; width: number; height: number };

/** The pictures of the viewer as they are, by id, or null for one that can't be read. They are megabytes each, and go as soon as nobody looks at them. */
export const useFulls = create<Record<string, Full | null>>()(() => ({}));

let wanted: readonly Shown[] = [];
let reading: { id: string; stop: AbortController } | null = null;

async function readFull(picture: Shown, signal: AbortSignal): Promise<Full> {
  const bytes = "bytes" in picture ? picture.bytes : await readFile(picture.source.path, picture.source.env, { type: pictureType(picture.source.path) ?? "", signal, urgent: true });
  const url = URL.createObjectURL(bytes);
  try {
    const image = new Image();
    image.src = url;
    // Ready to paint, so it takes the small one's place without a blank.
    await image.decode();
    const { width, height } = bytes.type === "image/svg+xml" ? svgSize(await bytes.text()) : { width: image.naturalWidth, height: image.naturalHeight };
    signal.throwIfAborted();
    return { url, bytes, width, height };
  } catch (failure) {
    URL.revokeObjectURL(url);
    throw failure;
  }
}

/** One at a time, the one that is looked at first. */
async function read() {
  const next = wanted.find(({ id }) => !(id in useFulls.getState()));
  if (reading?.id === next?.id) return;
  reading?.stop.abort();
  reading = null;
  if (!next) return;
  const mine = (reading = { id: next.id, stop: new AbortController() });
  const full = await readFull(next, mine.stop.signal).catch(() => null);
  if (reading !== mine) return void (full && URL.revokeObjectURL(full.url));
  reading = null;
  useFulls.setState({ [next.id]: full });
  void read();
}

let listening = false;

/** Has these here, in this order, and lets go of any other. */
export function wantFull(pictures: readonly Shown[]) {
  if (!listening) {
    listening = true;
    // One that could not be read may be, now that its machine is back.
    onConnected((env) => {
      const again = new Set(wanted.flatMap((one) => ("source" in one && one.source.env === env ? [one.id] : [])));
      useFulls.setState((held) => Object.fromEntries(Object.entries(held).filter(([id, full]) => full || !again.has(id))), true);
      void read();
    });
  }
  wanted = pictures;
  const held = Object.entries(useFulls.getState());
  const kept = held.filter(([id]) => pictures.some((one) => one.id === id));
  if (kept.length < held.length) {
    for (const [id, full] of held) if (full && !pictures.some((one) => one.id === id)) URL.revokeObjectURL(full.url);
    useFulls.setState(Object.fromEntries(kept), true);
  }
  void read();
}
