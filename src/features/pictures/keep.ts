import { filesHost } from "../../lib/host";
import type { Full } from "../../state/fullPictures";

/** The picture as the page draws it, as a PNG: what every app takes from the clipboard. */
async function asPng(image: HTMLImageElement, width: number, height: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.convertToBlob({ type: "image/png" });
}

export async function copyPicture({ bytes, url, width, height }: Full) {
  const image = new Image();
  image.src = url;
  await image.decode();
  await navigator.clipboard.write([new ClipboardItem({ "image/png": bytes.type === "image/png" ? bytes : asPng(image, width, height) })]);
}

/** Asks where, as any download, and writes the file as it is. */
export function savePicture({ bytes }: Full, file: string) {
  const url = URL.createObjectURL(bytes);
  const link = document.createElement("a");
  link.href = url;
  link.download = file;
  link.click();
  // It is read once the person says where.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const dataUrl = (bytes: Blob) =>
  new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => failed(reader.error);
    reader.readAsDataURL(bytes);
  });

/** The computer's own menu for a picture: Copy, and Save. Whether it could not do what was picked. */
export async function pictureMenu({ bytes }: Full, file: string, at: { x: number; y: number }): Promise<boolean> {
  return (await filesHost()?.imageMenu?.({ src: await dataUrl(bytes), name: file, ...at })) === "failed";
}
