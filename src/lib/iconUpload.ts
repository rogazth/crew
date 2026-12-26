import type { IconUpload } from "./protocol";

/** The kinds of image the daemon keeps as a workspace's icon, and the largest. */
export const UPLOAD_TYPES = "image/png,image/svg+xml,image/webp,image/jpeg,image/x-icon,image/vnd.microsoft.icon";
export const MAX_UPLOAD = 2 * 1024 * 1024;

/** A file's image type: what the browser says, else what its name says (an .ico often comes untyped). */
export function mimeOf(file: { name: string; type: string }): string {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const byExt: Record<string, string> = {
    png: "image/png",
    svg: "image/svg+xml",
    webp: "image/webp",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    ico: "image/x-icon",
  };
  return byExt[ext] ?? "";
}

/** A data URL's base64 bytes, as an upload carries them; null when it is not base64. */
export function splitDataUrl(url: string, mime: string): IconUpload | null {
  const at = url.indexOf(";base64,");
  if (!url.startsWith("data:") || at < 0) return null;
  return { mime, data: url.slice(at + ";base64,".length) };
}

/** The system's window for a file, for an image. Null when nothing was picked. */
export function pickImage(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: UPLOAD_TYPES });
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** A picked or dropped file, read for the daemon; refused here when too big or not an image. */
export async function readUpload(file: File): Promise<IconUpload> {
  const mime = mimeOf(file);
  if (!UPLOAD_TYPES.split(",").includes(mime)) throw new Error("Use a PNG, SVG, WebP, JPEG or ICO image");
  if (file.size > MAX_UPLOAD) throw new Error("The image is over 2 MB");
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("The image could not be read"));
    reader.readAsDataURL(file);
  });
  const upload = splitDataUrl(url, mime);
  if (!upload) throw new Error("The image could not be read");
  // A file can say it is an image and not be one.
  const image = new Image();
  image.src = `data:${mime};base64,${upload.data}`;
  await image.decode().catch(() => {
    throw new Error("The image could not be read");
  });
  return upload;
}
