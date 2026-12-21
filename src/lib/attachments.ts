import { readFileBase64 } from "./api";
import type { AttachedFile, Block } from "./blocks";
import { fileKey } from "./fileKey";

/** What Claude's image blocks accept; anything else travels as a path. */
const INLINE_IMAGE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export function extensionOf(name: string): string {
  const index = name.lastIndexOf(".");
  return index > 0 ? name.slice(index + 1).toLowerCase() : "";
}

export function imageMime(name: string): string | null {
  return INLINE_IMAGE[extensionOf(name)] ?? null;
}

export function isImage(file: AttachedFile): boolean {
  return file.kind === "image" || (file.kind === undefined && imageMime(file.name) !== null);
}

export function attachedFrom(path: string, size?: number): AttachedFile {
  const name = path.split("/").pop() ?? path;
  return {
    name,
    path,
    kind: imageMime(name) ? "image" : "file",
    ...(size !== undefined ? { size } : {}),
  };
}

const MAX_CACHED = 64;
const cache = new Map<string, Promise<string>>();

/**
 * A `data:` URL for the thumbnail and the lightbox; the last 64 stay warm.
 * `envId` is the machine the file is on: two can have the same path.
 */
export function imageSrc(path: string, envId: string): Promise<string> {
  const key = fileKey(envId, path);
  let pending = cache.get(key);
  if (!pending) {
    pending = readFileBase64(path, envId).then(({ mime, data }) => `data:${mime};base64,${data}`);
    pending.catch(() => cache.delete(key));
    cache.set(key, pending);
    if (cache.size > MAX_CACHED) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }
  return pending;
}

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 10 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** Every image the blocks captured, in order: what a run or a turn's fold shows under its line. */
export function capturesOf(blocks: readonly Block[]): AttachedFile[] {
  return blocks.flatMap((block) => (block.files ?? []).filter(isImage));
}
