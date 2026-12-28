import type { LinksHost } from "../../src/lib/linkHost.ts";
import { iconType } from "../browser/icon-type.ts";
import { get, type Reach } from "./get.ts";
import { lettersOf, saysOf } from "./page.ts";

const ICON = { accept: "image/*", most: 512 * 1024, within: 6000 };
const PAGE = { accept: "text/html,application/xhtml+xml", most: 1024 * 1024, cut: true, within: 6000 };
const IMAGE = { accept: "image/avif,image/webp,image/png,image/jpeg,image/gif", most: 3 * 1024 * 1024, within: 5000 };

const PICTURES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
/** An SVG is a document, so it is not one of them. */
const ICONS = new Set([...PICTURES, "image/x-icon", "image/bmp"]);

/** A picture as an address the window can draw, by what is in it: what its server says it is counts for nothing. */
function drawable(body: Buffer, kinds: ReadonlySet<string>): string | null {
  const type = iconType(body);
  return type && kinds.has(type) ? `data:${type};base64,${body.toString("base64")}` : null;
}

/** With this many in their turn, one more is not asked now. */
const MOST_WAITING = 200;

/** So many at once, and the rest in their turn. */
function gate(most: number) {
  let busy = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T | undefined> => {
    if (waiting.length >= MOST_WAITING) return undefined;
    if (busy >= most) await new Promise<void>((go) => waiting.push(go));
    else busy += 1;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else busy -= 1;
    }
  };
}

/** It may be another thing later: busy, or broken. */
const isPassing = (status: number) => status >= 500 || status === 408 || status === 429;

/** What is asked of the web for a link: its site's icon as it is drawn, and its page only as someone rests on it. */
export function linkReader(reach: Reach): LinksHost {
  const icons = gate(6);
  const pages = gate(3);

  const image = async (url: string) => {
    const got = await get(url, IMAGE, reach).catch(() => null);
    return got?.status === 200 ? drawable(got.body, PICTURES) : null;
  };

  return {
    icon: (written) =>
      icons(async () => {
        const origin = URL.parse(written)?.origin;
        if (!origin || origin === "null") return null;
        try {
          // The origin and nothing else of the link: what is after it may say something.
          const { status, body } = await get(`${origin}/favicon.ico`, ICON, reach);
          if (isPassing(status)) return undefined;
          return status === 200 ? drawable(body, ICONS) : null;
        } catch {
          return undefined;
        }
      }),
    page: (written) =>
      pages(async () => {
        try {
          const { url, status, type, body } = await get(written, PAGE, reach);
          if (isPassing(status)) return undefined;
          if (status !== 200 || !/^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(type)) return null;
          const says = saysOf(lettersOf(body, type), url);
          return says && { ...says, image: says.image && (await image(says.image)) };
        } catch {
          return undefined;
        }
      }),
  };
}
