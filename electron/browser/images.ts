/**
 * What a page shows of other sites in its pictures. One that was asked for with the person's cookies may be theirs alone, as a frame of that site
 * is, so a picture of the page has it painted over. That is done on the picture itself: nothing in the page can undo it.
 */

import { nativeImage } from "electron";
import { siteOf } from "../../src/lib/browser/site";
import type { Covered, Page } from "./agent-tools";
import type { May } from "./document";

/** Kept across documents: Chromium shows a picture it has in memory without asking anybody for it again. */
const KEPT = 20_000;
/** For each address asked for, those it led to that the person's cookies went to. One that is not here is taken for private. */
const known = new Map<string, readonly string[]>();
/** The addresses each request under way has gone by. */
const ways = new Map<number, string[]>();
/** The sites the person gave a name and a password, which go with no cookie and no header anybody sees. */
const signedInto = new Set<string>();

const plain = (url: string) => url.split("#", 1)[0]!;

export function noteAsked(id: number, url: string): void {
  const way = ways.get(id) ?? [];
  if (!way.includes(plain(url))) way.push(plain(url));
  ways.delete(id);
  ways.set(id, way);
  if (ways.size > KEPT) ways.delete(ways.keys().next().value!);
}

export function noteSent(id: number, url: string, headers: Record<string, string>): void {
  noteAsked(id, url);
  const at = plain(url);
  const mine = Object.keys(headers).some((name) => /^(cookie|authorization)$/i.test(name)) ? [at] : [];
  for (const from of ways.get(id)!) {
    const before = known.get(from) ?? [];
    known.delete(from);
    known.set(from, [...new Set([...before, ...mine])]);
  }
  while (known.size > KEPT) known.delete(known.keys().next().value!);
}

export const noteOver = (id: number): void => void ways.delete(id);
export const noteSignedIn = (url: string): void => void signedInto.add(siteOf(url) ?? "");

/** The site whose picture for the person alone this may be, if the agent has no leave for it. */
export function privateSite(url: string, may: May): string | null {
  if (!/^https?:/i.test(url)) return null;
  const at = plain(url);
  const led = known.get(at) ?? known.get(at.replace(/^http:/i, "https:")) ?? [at];
  const whose = [...led, ...(signedInto.has(siteOf(at) ?? "") ? [at] : [])].find((to) => !may({ url: to, origin: "null" }));
  return whose === undefined ? null : siteOf(whose);
}

type Strings = { index: number[]; value: number[] };
type Snapshot = {
  strings: string[];
  documents: {
    baseURL: number;
    frameId: number;
    contentWidth: number;
    nodes: { parentIndex: number[]; nodeName: number[]; backendNodeId: number[]; attributes: number[][]; currentSourceURL: Strings; contentDocumentIndex: Strings };
    layout: { nodeIndex: number[]; styles: number[][]; bounds: number[][] };
  }[];
};
type Metrics = { cssVisualViewport: { pageX: number; pageY: number; scale: number }; cssContentSize: { width: number } };

/** Those drawn inside the box of what has them. The rest may be drawn anywhere: with one of those there is no picture. */
const INSIDE = ["background-image", "content", "mask-image"];
const ANYWHERE = ["list-style-image", "border-image-source"];
const MOVES = ["filter", "-webkit-box-reflect"];
const STYLES = [...INSIDE, ...ANYWHERE, ...MOVES];
/** What an SVG draws somewhere else than where it is written. */
const REUSED = /^(pattern|mask|clippath|marker|symbol|filter|feimage)$/i;
const SPREADS = /url\(|drop-shadow|\b(above|below|left|right)\b/;
const URLS = /url\("((?:[^"\\]|\\.)*)"\)/g;

export const TOO_FREE = (site: string) =>
  `The page shows pictures of ${site}, which the user has not let you use, in a way that cannot be covered, so no picture was taken. browser_snapshot still reads the page itself.`;
const KEEPS_CHANGING = "The page keeps changing the pictures it shows of sites the user has not let you use, so no picture was taken. browser_snapshot still reads the page itself.";

type Box = readonly [x: number, y: number, width: number, height: number];
type Cover = { boxes: Box[]; sites: string[]; unit: number };

/** A canvas that drew something of another site, or a picture still shown while its element is on to another address. In a world of Crew's own. */
const HIDES = `function () {
  if (this.localName === "img") return !this.complete;
  if (!this.width || !this.height) return false;
  const one = document.createElement("canvas");
  one.width = one.height = 1;
  const pen = one.getContext("2d");
  try { pen.drawImage(this, 0, 0, 1, 1); pen.getImageData(0, 0, 1, 1); return false; } catch { return true; }
}`;

async function coversOf(page: Pick<Page, "send">, may: May): Promise<Cover> {
  const { documents, strings } = await page.send<Snapshot>("DOMSnapshot.captureSnapshot", { computedStyles: STYLES });
  const { cssContentSize } = await page.send<Metrics>("Page.getLayoutMetrics");
  const sites = new Set<string>();
  const boxes: Box[] = [];
  /** The documents with something to cover: seen from the top, it is the whole frame. */
  const spoilt = new Set<number>();
  for (let at = documents.length - 1; at >= 0; at--) {
    const { nodes, layout, baseURL, frameId } = documents[at]!;
    const current = new Map(nodes.currentSourceURL.index.map((node, i) => [node, strings[nodes.currentSourceURL.value[i]!] ?? ""]));
    const inner = new Map(nodes.contentDocumentIndex.index.map((node, i) => [node, nodes.contentDocumentIndex.value[i]!]));
    const name = (node: number) => strings[nodes.nodeName[node]!] ?? "";
    const base = strings[baseURL] ?? "";
    const found = new Map<number, string>();
    const look = (node: number, url: string) => {
      const site = URL.canParse(url, base) ? privateSite(new URL(url, base).href, may) : null;
      if (site !== null) found.set(node, site);
    };
    for (let node = 0; node < nodes.nodeName.length; node++) {
      if (!/^(img|image|feimage|video|input|object|embed)$/i.test(name(node))) continue;
      look(node, current.get(node) ?? "");
      const attributes = nodes.attributes[node] ?? [];
      for (let i = 0; i < attributes.length; i += 2) if (/^(src|poster|data|(xlink:)?href)$/i.test(strings[attributes[i]!] ?? "") && attributes[i + 1]! >= 0) look(node, strings[attributes[i + 1]!]!);
    }
    const style = (row: number, of: string) => strings[layout.styles[row]?.[STYLES.indexOf(of)] ?? -1] ?? "";
    const rowOf = new Map<number, number>();
    const asks: [number, string][] = [];
    for (const [row, node] of layout.nodeIndex.entries()) {
      if (!rowOf.has(node)) rowOf.set(node, row);
      for (const of of [...INSIDE, ...ANYWHERE])
        for (const [, url] of style(row, of).matchAll(URLS)) {
          const site = privateSite(url!.replace(/\\(.)/g, "$1"), may);
          if (site === null) continue;
          // The background of the whole page is not kept to its box.
          if (ANYWHERE.includes(of) || /^(html|body)$/i.test(name(node))) throw new Error(TOO_FREE(site));
          found.set(node, site);
        }
      if (/^(canvas|img)$/i.test(name(node)) && !found.has(node)) asks.push([node, name(node)]);
      if (spoilt.has(inner.get(node) ?? -1)) found.set(node, "");
    }
    if (asks.length > 0) {
      const { executionContextId } = await page.send<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId: strings[frameId], worldName: "crew" });
      const hides = await Promise.all(
        asks.map(async ([node]) => {
          const { object } = await page.send<{ object: { objectId: string } }>("DOM.resolveNode", { backendNodeId: nodes.backendNodeId[node], executionContextId });
          return (await page.send<{ result: { value?: unknown } }>("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: HIDES, returnByValue: true })).result.value !== false;
        }),
      );
      for (const [i, [node]] of asks.entries()) if (hides[i]) found.set(node, "");
    }
    for (const [node, site] of found) {
      if (site) sites.add(site);
      for (let up = node; up >= 0; up = nodes.parentIndex[up] ?? -1) {
        const row = rowOf.get(up);
        if (REUSED.test(name(up)) || (row !== undefined && MOVES.some((of) => SPREADS.test(style(row, of))))) throw new Error(TOO_FREE(site || "another site"));
      }
      for (const [row, of] of layout.nodeIndex.entries()) if (of === node && layout.bounds[row]![2]! > 0 && layout.bounds[row]![3]! > 0) at === 0 ? boxes.push(layout.bounds[row] as unknown as Box) : spoilt.add(at);
    }
  }
  return { boxes, sites: [...sites].sort(), unit: (documents[0]?.contentWidth ?? 1) / (cssContentSize.width || 1) || 1 };
}

const GREY = 0x9a;

/** The picture with those boxes in grey. `full`: it is of the whole page, and not of what is on screen. */
async function painted(page: Pick<Page, "send">, data: string, { boxes, unit }: Cover, full: boolean): Promise<string> {
  const { cssVisualViewport: view } = await page.send<Metrics>("Page.getLayoutMetrics");
  const { result } = await page.send<{ result: { value?: unknown } }>("Runtime.callFunctionOn", { objectId: await worldOf(page), functionDeclaration: "function () { return devicePixelRatio; }", returnByValue: true });
  const picture = nativeImage.createFromBuffer(Buffer.from(data, "base64"));
  const { width, height } = picture.getSize();
  const pixels = picture.toBitmap();
  const scale = Number(result.value) * (full ? 1 : view.scale);
  const [left, top] = full ? [0, 0] : [view.pageX, view.pageY];
  const within = (value: number, most: number) => Math.min(most, Math.max(0, value));
  for (const [x, y, w, h] of boxes) {
    const [x0, x1] = [within(Math.floor((x / unit - left) * scale) - 2, width), within(Math.ceil(((x + w) / unit - left) * scale) + 2, width)];
    const [y0, y1] = [within(Math.floor((y / unit - top) * scale) - 2, height), within(Math.ceil(((y + h) / unit - top) * scale) + 2, height)];
    for (let row = y0; row < y1; row++) pixels.fill(GREY, (row * width + x0) * 4, (row * width + x1) * 4);
  }
  return nativeImage.createFromBitmap(pixels, { width, height }).toPNG().toString("base64");
}
async function worldOf(page: Pick<Page, "send">): Promise<string> {
  const { frameTree } = await page.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
  const { executionContextId } = await page.send<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "crew" });
  return (await page.send<{ result: { objectId: string } }>("Runtime.evaluate", { expression: "self", contextId: executionContextId })).result.objectId;
}

/** Every address that an element shows, or showed, while the picture is taken: a script may bring one for a moment, between two looks. */
const WATCH = `function () {
  const names = ["src", "srcset", "poster", "data", "href", "xlink:href", "style"];
  const seen = new Set();
  const say = (value) => { for (const one of String(value ?? "").split(/[\\s,"'()]+/)) if (one) try { seen.add(new URL(one, document.baseURI).href); } catch {} };
  const look = (node) => { if (node.nodeType === 1) for (const one of [node, ...node.querySelectorAll("*")]) for (const name of names) if (one.hasAttribute(name)) say(one.getAttribute(name)); };
  const hear = (records) => { for (const { type, target, attributeName, oldValue, addedNodes, removedNodes } of records) if (type === "attributes") { say(oldValue); say(target.getAttribute(attributeName)); } else for (const node of [...addedNodes, ...removedNodes]) look(node); };
  const watch = new MutationObserver(hear);
  watch.observe(document, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: names });
  return () => { hear(watch.takeRecords()); watch.disconnect(); return [...seen]; };
}`;

const TRIES = 4;

/** Takes the picture, with what is not the agent's to see painted over, and says whose that was. What moves meanwhile spoils it: it is taken again, and in the end not at all. */
export async function covered(page: Pick<Page, "send">, may: May, full: boolean, take: () => Promise<string | null>): Promise<Covered> {
  for (let tries = 0; tries < TRIES; tries++) {
    try {
      // Nothing of the page's own runs or moves between the looks and the picture. What it had to do waits, and none of it is lost, also in a document that comes meanwhile.
      await page.send("Page.setWebLifecycleState", { state: "frozen" });
      await page.send("Animation.enable");
      await page.send("Animation.setPlaybackRate", { playbackRate: 0 });
      const { result: over } = await page.send<{ result: { objectId: string } }>("Runtime.callFunctionOn", { objectId: await worldOf(page), functionDeclaration: WATCH });
      const before = await coversOf(page, may);
      const data = await take();
      const after = await coversOf(page, may);
      const { result: passed } = await page.send<{ result: { value?: string[] } }>("Runtime.callFunctionOn", { objectId: over.objectId, functionDeclaration: "function () { return this(); }", returnByValue: true });
      if (JSON.stringify(before) !== JSON.stringify(after) || !passed.value || passed.value.some((url) => privateSite(url, may) !== null)) continue;
      return { data: data && before.boxes.length > 0 ? await painted(page, data, before, full) : data, sites: before.sites, count: before.boxes.length };
    } finally {
      await page.send("Animation.setPlaybackRate", { playbackRate: 1 }).catch(() => {});
      await page.send("Animation.disable").catch(() => {});
      await page.send("Page.setWebLifecycleState", { state: "active" }).catch(() => {});
    }
  }
  throw new Error(KEEPS_CHANGING);
}
