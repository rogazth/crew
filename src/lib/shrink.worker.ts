import { groundOf, type Ground } from "./ground";
import { smallScale } from "./pictures";

/** Makes pictures small away from the window's thread: a screenshot takes longer to draw than a frame lasts. */

/** `picture`: a file's bytes, or one that is drawn already, with the size it is meant to have. `density`: the screen's. */
export type ToShrink = { id: number; picture: Blob | ImageBitmap; density: number; size?: { width: number; height: number } };
export type Shrunk = { id: number; made: { blob: Blob; width: number; height: number; ground: Ground } | null };

async function shrink({ picture, density, size }: ToShrink): Promise<NonNullable<Shrunk["made"]>> {
  const image = picture instanceof Blob ? await createImageBitmap(picture) : picture;
  try {
    const { width, height } = size ?? image;
    const scale = smallScale(image, density);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    const paper = canvas.getContext("2d", { willReadFrequently: true })!;
    paper.imageSmoothingQuality = "high";
    paper.drawImage(image, 0, 0, canvas.width, canvas.height);
    const ground = groundOf(paper.getImageData(0, 0, canvas.width, canvas.height).data);
    return { blob: await canvas.convertToBlob({ type: "image/webp", quality: 0.85 }), width, height, ground };
  } finally {
    image.close();
  }
}

self.onmessage = async ({ data }: MessageEvent<ToShrink>) => {
  const made = await shrink(data).catch(() => null);
  self.postMessage({ id: data.id, made } satisfies Shrunk);
};
