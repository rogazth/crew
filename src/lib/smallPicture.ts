import type { Ground } from "./ground";
import { smallScale } from "./pictures";
import type { Shrunk, ToShrink } from "./shrink.worker";

/** A picture as a chat shows it: small, with the size it has of its own, and what it is drawn on when it is clear. */
export type Small = { url: string; width: number; height: number; ground: Ground };

/** With nothing to do for this long, what makes them goes. */
const IDLE_MS = 10_000;

type Waiting = { done: (small: Small) => void; failed: (reason: Error) => void };
const waiting = new Map<number, Waiting>();
let worker: Worker | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let last = 0;

function stop() {
  worker?.terminate();
  worker = null;
}

function start(): Worker {
  const made = new Worker(new URL("./shrink.worker.ts", import.meta.url), { type: "module" });
  made.onmessage = ({ data: { id, made } }: MessageEvent<Shrunk>) => {
    const one = waiting.get(id);
    waiting.delete(id);
    if (waiting.size === 0) idle = setTimeout(stop, IDLE_MS);
    if (made) one?.done({ url: URL.createObjectURL(made.blob), width: made.width, height: made.height, ground: made.ground });
    else one?.failed(new Error("Not a picture"));
  };
  made.onerror = () => {
    for (const one of waiting.values()) one.failed(new Error("The picture could not be drawn"));
    waiting.clear();
    stop();
  };
  return made;
}

/** The size an SVG says it has, or the one its drawing is laid out in. */
export function svgSize(text: string): { width: number; height: number } {
  const root = /<svg\b[^>]*>/i.exec(text)?.[0] ?? "";
  const said = (name: string) => Number(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, "i").exec(root)?.[1]);
  const [width, height] = [said("width"), said("height")];
  if (width > 0 && height > 0) return { width, height };
  const [, , across = 0, down = 0] = (/\sviewBox\s*=\s*["']([^"']+)/i.exec(root)?.[1] ?? "").trim().split(/[\s,]+/).map(Number);
  if (!(across > 0 && down > 0)) return { width: 300, height: 150 };
  if (width > 0) return { width, height: (width * down) / across };
  return height > 0 ? { width: (height * across) / down, height } : { width: across, height: down };
}

/** An SVG is lines, so it is drawn as sharp as the screen is, and only as an image: nothing in it runs or asks for anything. */
async function drawnSvg(file: Blob, density: number): Promise<Pick<ToShrink, "picture" | "size">> {
  const size = svgSize(await file.text());
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = smallScale(size, density, density);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(size.width * scale)), Math.max(1, Math.round(size.height * scale)));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { picture: canvas.transferToImageBitmap(), size };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A picture made small, so that a chat full of screenshots holds a few kilobytes of each. */
export async function smallPicture(file: Blob): Promise<Small> {
  const density = Math.min(2, Math.max(1, devicePixelRatio));
  const job = file.type === "image/svg+xml" ? await drawnSvg(file, density) : { picture: file };
  clearTimeout(idle);
  worker ??= start();
  const id = (last += 1);
  return new Promise((done, failed) => {
    waiting.set(id, { done, failed });
    worker!.postMessage({ id, density, ...job } satisfies ToShrink, job.picture instanceof Blob ? [] : [job.picture]);
  });
}
