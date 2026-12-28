import { spaceOfHost } from "./browser/space";
import { groundOfLogo, type Ground } from "./ground";
import { linksHost } from "./host";

/** A site's icon, small, as each of the two sheets has it: one of black ink has a ground of its own in the dark. */
export type SiteInk = { light: string; dark: string };
/** Null: its site has none. `kept`: a link to it was drawn, so it is there from the first paint the next time. */
type Known = { ink: SiteInk | null; at: number; kept: boolean };

const KEY = "crew:site-icons";
const MOST = 200;
const DAY = 86_400_000;
/** One that a site did not have may be there another day, and one that it had may be another. */
const GOOD_FOR = { none: DAY, some: 30 * DAY };
const SIDE = 32;
/** More points than this are not drawn: a small file may hold a very large picture. */
const POINTS = 4_000_000;

const known = new Map<string, Known>();
const asking = new Set<string>();
/** Nobody answered. They are asked again with another network, or the next time the window opens. */
const lost = new Set<string>();
const hearing = new Set<() => void>();

const isInk = (value: unknown): value is SiteInk => typeof (value as SiteInk | null)?.light === "string" && typeof (value as SiteInk).dark === "string";

function read() {
  try {
    for (const [origin, ink, at] of JSON.parse(localStorage.getItem(KEY) ?? "[]") as [string, unknown, number][])
      if (typeof origin === "string" && typeof at === "number" && (ink === null || isInk(ink))) known.set(origin, { ink, at, kept: true });
  } catch {
    // Nothing is kept here, or it can't be read: they are asked again.
  }
}
read();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify([...known].flatMap(([origin, { ink, at, kept }]) => (kept ? [[origin, ink, at]] : []))));
  } catch {
    // There is no room. They are here until the window closes.
  }
}

/** The one that was known first goes, once there are too many. */
function learn(origin: string, now: Known) {
  known.delete(origin);
  known.set(origin, now);
  for (const old of known.keys()) {
    if (known.size <= MOST) break;
    known.delete(old);
  }
  if (now.kept) save();
  for (const hear of hearing) hear();
}

export function onSiteIcons(hear: () => void): () => void {
  hearing.add(hear);
  return () => hearing.delete(hear);
}

/** What of a link says whose icon it has. Null: it is not one of the web. */
export function siteOf(url: string): string | null {
  const at = URL.parse(url);
  return at && /^https?:$/.test(at.protocol) ? at.origin : null;
}

/** A link's icon, if it is known. Nothing is asked for. */
export function siteInk(url: string): SiteInk | null {
  const site = siteOf(url);
  return (site && known.get(site)?.ink) || null;
}

/** Asks for the icon of a link's site, unless it is known: by its origin, and nothing else of the link goes out. Main looks at where that is. */
export function wantIcon(url: string) {
  const site = siteOf(url);
  const host = linksHost();
  if (!site || !host || asking.has(site) || lost.has(site)) return;
  const held = known.get(site);
  if (held && !held.kept) learn(site, { ...held, kept: true });
  if (held && Date.now() - held.at < GOOD_FOR[held.ink ? "some" : "none"]) return;
  const { hostname, port } = new URL(site);
  const space = spaceOfHost(hostname);
  if (port || (space !== null && space !== "web")) return;
  asking.add(site);
  void host
    .icon(site)
    .then(async (icon) => {
      if (icon === undefined) lost.add(site);
      else learn(site, { ink: icon ? await inkOf(icon) : null, at: Date.now(), kept: true });
    })
    .catch(() => lost.add(site))
    .finally(() => asking.delete(site));
}
globalThis.addEventListener?.("online", () => lost.clear());

/** A page that is open brought its own. It is not written down until a link to it is drawn: it says where someone was. */
export function broughtIcon(page: string, icon: string) {
  const site = siteOf(page);
  if (!site || known.get(site)?.ink) return;
  void inkOf(icon).then((ink) => ink && learn(site, { ink, at: Date.now(), kept: known.get(site)?.kept ?? false }));
}

/** A picture that came from outside, once it is known that it can be drawn. */
export async function pictureOf(src: string, points: number): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.src = src;
  try {
    // Its size is known here, and nothing of it is drawn yet.
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
    });
    if (image.naturalWidth === 0 || image.naturalWidth * image.naturalHeight > points) return null;
    await image.decode();
    return image;
  } catch {
    return null;
  }
}

async function inkOf(icon: string): Promise<SiteInk | null> {
  const image = await pictureOf(icon, POINTS);
  if (!image) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const paper = canvas.getContext("2d", { willReadFrequently: true })!;
  paper.imageSmoothingQuality = "high";
  const draw = (ground: Ground) => {
    paper.clearRect(0, 0, SIDE, SIDE);
    if (ground) {
      paper.fillStyle = ground === "light" ? "#fff" : "#1c1c1d";
      paper.beginPath();
      paper.roundRect(0, 0, SIDE, SIDE, 7);
      paper.fill();
    }
    const room = ground ? SIDE - 6 : SIDE;
    const scale = room / Math.max(image.naturalWidth, image.naturalHeight);
    const [width, height] = [image.naturalWidth * scale, image.naturalHeight * scale];
    paper.drawImage(image, (SIDE - width) / 2, (SIDE - height) / 2, width, height);
    return canvas.toDataURL("image/png");
  };
  const bare = draw(null);
  const { data } = paper.getImageData(0, 0, SIDE, SIDE);
  // One that is all clear is as if there were none.
  if (!data.some((value, at) => at % 4 === 3 && value > 24)) return null;
  const ground = groundOfLogo(data);
  // A tile of black is seen in the light, and one of white in the dark: only what has no ground of its own is lost.
  return { light: ground === "dark" ? draw("dark") : bare, dark: ground === "light" ? draw("light") : bare };
}
