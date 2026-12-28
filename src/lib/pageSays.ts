import { linksHost } from "./host";
import { pictureOf } from "./siteIcons";

/** What a card draws of a page. `wide`: its picture goes across. */
export type PageCard = { title: string; description: string; picture: { src: string; wide: boolean } | null };

const MOST = 40;
const POINTS = 40_000_000;
/** As a card has them, at twice the points. */
const WIDE = { width: 584, height: 306 };
const SMALL = { width: 112, height: 112 };

const known = new Map<string, PageCard | null>();
const asking = new Map<string, Promise<PageCard | null>>();

/** Made small, and cut as it is drawn: what is held is that, and not the picture as it came. */
async function pictureIn(src: string): Promise<PageCard["picture"]> {
  const image = await pictureOf(src, POINTS);
  if (!image) return null;
  const { naturalWidth: across, naturalHeight: down } = image;
  // One of a few points is there to count who looks.
  if (across < 48 || down < 48) return null;
  const wide = across >= 280 && across / down >= 1.4;
  const { width, height } = wide ? WIDE : SMALL;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const paper = canvas.getContext("2d")!;
  paper.imageSmoothingQuality = "high";
  const scale = Math.max(width / across, height / down);
  paper.drawImage(image, (width - across * scale) / 2, (height - down * scale) / 2, across * scale, down * scale);
  return { src: canvas.toDataURL("image/webp", 0.85), wide };
}

async function ask(url: string): Promise<PageCard | null> {
  const says = await linksHost()?.page(url);
  // Nobody answered: the next time may be another.
  if (says === undefined) return null;
  const card = says && { title: says.title, description: says.description === says.title ? "" : says.description, picture: says.image ? await pictureIn(says.image) : null };
  if (known.size >= MOST) known.delete(known.keys().next().value!);
  known.set(url, card);
  return card;
}

/** What the page of a link says of itself, with its picture ready to be drawn. Null: nothing, or it could not be had. */
export function pageCard(url: string): Promise<PageCard | null> {
  const held = known.get(url);
  if (held !== undefined) return Promise.resolve(held);
  const already = asking.get(url);
  if (already) return already;
  const asked = ask(url)
    .catch(() => null)
    .finally(() => asking.delete(url));
  asking.set(url, asked);
  return asked;
}
