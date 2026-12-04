/**
 * What a web page says about itself, for the card a chat link shows on hover.
 * This Mac's daemon reads the page (`link_preview`, crew-core's
 * `link_preview.rs`): it refuses private addresses, cuts the text, and hands the
 * picture back as a `data:` URL, so the card needs nothing past the app's CSP.
 * Kept here for the run: a link hovered again shows its card at once.
 */

/** The daemon's answer (crew-core `link_preview::LinkPreview`). */
export type LinkPreview = {
  /** Where the page ended up, after redirects. */
  url: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  /** The page's picture, as a `data:` URL. */
  image: string | null;
};

/** null: the page has nothing to show beyond its address, or could not be read. */
export type LoadedPreview = LinkPreview | null;

type Fetcher = (url: string) => Promise<LinkPreview | null>;

const KEEP = 200;
const loaded = new Map<string, LoadedPreview>();
const pending = new Map<string, Promise<LoadedPreview>>();

const ask: Fetcher = (url) => import("./api").then((api) => api.linkPreview(url));

function keep(href: string, value: LoadedPreview) {
  loaded.delete(href);
  loaded.set(href, value);
  if (loaded.size > KEEP) loaded.delete(loaded.keys().next().value!);
}

/** A link worth asking about: http(s), not this machine or the local network. The daemon checks again, after DNS. */
export function previewable(href: string | undefined): href is string {
  if (!href || href.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  if (!host.includes(".") || host === "localhost" || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) return false;
  if (/^\[/.test(host)) return false;
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127))
      return false;
  }
  return true;
}

/** undefined: not asked yet, or still on its way. */
export function cachedLinkPreview(href: string): LoadedPreview | undefined {
  return loaded.get(href);
}

/** One request per link however many hovers ask; a failure is "nothing to show", never an error. */
export function loadLinkPreview(href: string, fetcher: Fetcher = ask): Promise<LoadedPreview> {
  const known = loaded.get(href);
  if (known !== undefined) return Promise.resolve(known);
  if (!previewable(href)) {
    keep(href, null);
    return Promise.resolve(null);
  }
  let running = pending.get(href);
  if (!running) {
    running = fetcher(href)
      .catch(() => null)
      .then((preview) => {
        const useful = preview && (preview.title || preview.description || preview.image) ? clean(preview) : null;
        keep(href, useful);
        return useful;
      })
      .finally(() => pending.delete(href));
    pending.set(href, running);
  }
  return running;
}

/** Only a raster `data:` picture is drawn: anything else the daemon would never send is dropped. */
function clean(preview: LinkPreview): LinkPreview {
  const image = preview.image && /^data:image\/(png|jpeg|gif|webp);base64,/.test(preview.image) ? preview.image : null;
  return { ...preview, image };
}

/** The link's own address, split for the card's footer: the host without `www.`, and what follows it. */
export function addressOf(href: string): { host: string; path: string } {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { host: href, path: "" };
  }
  const rest = `${url.pathname === "/" ? "" : url.pathname}${url.search}`;
  let path = rest;
  try {
    path = decodeURI(rest);
  } catch {
    // a malformed escape shows as written
  }
  return { host: url.hostname.replace(/^www\./i, ""), path };
}

/**
 * Where a redirect ended, when that is another site than the link names. The card always
 * shows the link's own address; another landing site is only ever a "via" note, so a link
 * cannot pass itself off as the site it redirects to.
 */
export function landedHost(href: string, final: string | undefined): string | null {
  if (!final) return null;
  const own = addressOf(href).host.toLowerCase();
  let landed: URL;
  try {
    landed = new URL(final);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(landed.protocol)) return null;
  const host = landed.hostname.replace(/^www\./i, "").toLowerCase();
  return host && host !== own ? host : null;
}

/** For tests. */
export function forgetLinkPreviews(): void {
  loaded.clear();
  pending.clear();
}
