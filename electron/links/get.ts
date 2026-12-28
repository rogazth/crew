import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { type Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { spaceOfHost } from "../../src/lib/browser/space.ts";
import { isPublicAddress } from "./address.ts";

const REDIRECTS = 5;
const LONGEST_URL = 4096;
/** It says what it is, and nothing of whose it is. */
const AGENT = "Mozilla/5.0 (compatible; LinkPreview/1.0)";

export type Asked = {
  accept: string;
  /** The most bytes of it, once unpacked. */
  most: number;
  /** What is past them is left, and not a reason to refuse it. */
  cut?: boolean;
  /** For all of it: names, redirects and what comes. */
  within: number;
};
export type Got = { url: URL; status: number; type: string; body: Buffer };

/** How the network is reached: the tests have their own. */
export type Reach = {
  resolve(host: string): Promise<string[]>;
  open(url: URL, address: string, accept: string, signal: AbortSignal): Promise<IncomingMessage>;
};

/** Not asked for, or not taken: where it leads, or how much it is. */
export class Refused extends Error {}

const bare = (hostname: string) => hostname.replace(/^\[|\]$/g, "");

/** An address that may be asked: of the web, on its usual port, with no name nor password in it. */
function readable(address: string, from?: URL): URL {
  const url = URL.parse(address, from);
  if (!url || url.href.length > LONGEST_URL || !/^https?:$/.test(url.protocol) || url.username || url.password || url.port) throw new Refused("not an address of the web");
  const space = spaceOfHost(url.hostname);
  if (space !== null && space !== "web") throw new Refused("near");
  return url;
}

/** Where a site is. If any of its addresses is not public it is not asked at all: a name may answer one thing now and another later. */
async function placeOf(url: URL, { resolve }: Reach): Promise<string> {
  const host = bare(url.hostname);
  const all = isIP(host) ? [host] : await resolve(host);
  if (all.length === 0 || !all.every((address) => isPublicAddress(address))) throw new Refused("not public");
  return all.find((address) => isIP(address) === 4) ?? all[0]!;
}

/** Connects to that very address, and no name is looked up again. There is no session: no cookies go, and none are kept. */
export function openAt(url: URL, address: string, accept: string, signal: AbortSignal, port = url.protocol === "https:" ? 443 : 80): Promise<IncomingMessage> {
  const host = bare(url.hostname);
  return new Promise((resolve, reject) => {
    const headers = { host: url.host, accept, "accept-encoding": "gzip, deflate, br", "user-agent": AGENT };
    const options = { host: address, port, path: url.pathname + url.search, headers, agent: false as const, signal, maxHeaderSize: 64 * 1024 };
    const request = url.protocol === "https:" ? https.get({ ...options, servername: isIP(host) ? "" : host, rejectUnauthorized: true }) : http.get(options);
    request.once("response", resolve);
    // It stays: one that is cut off later says so here too.
    request.on("error", reject);
  });
}

function unpacked(response: IncomingMessage): Readable {
  const packing = response.headers["content-encoding"]?.trim().toLowerCase() ?? "identity";
  if (packing === "identity" || packing === "") return response;
  const unpack = { gzip: createGunzip, "x-gzip": createGunzip, deflate: createInflate, br: createBrotliDecompress }[packing];
  if (!unpack) throw new Refused("packed in a way that is not known");
  const out = unpack();
  response.on("error", (error) => out.destroy(error));
  return response.pipe(out);
}

async function bodyOf(response: IncomingMessage, { most, cut = false }: Asked): Promise<Buffer> {
  const pieces: Buffer[] = [];
  let size = 0;
  for await (const piece of unpacked(response) as AsyncIterable<Buffer>) {
    size += piece.length;
    if (size > most && !cut) throw new Refused("too big");
    pieces.push(piece);
    if (size >= most && cut) break;
  }
  return Buffer.concat(pieces).subarray(0, most);
}

const inTime = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise((resolve, reject) => {
    const late = () => reject(new Refused("too long"));
    if (signal.aborted) late();
    signal.addEventListener("abort", late, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", late));
  });

/**
 * Asks for something an agent wrote the address of. Each place it leads to is looked at as the first one was: its name, where that name is, and
 * the connection goes there. It throws when it may not be asked, and when nobody answers.
 */
export async function get(address: string, asked: Asked, reach: Reach): Promise<Got> {
  const signal = AbortSignal.timeout(asked.within);
  let url = readable(address);
  for (let hops = 0; ; hops += 1) {
    const place = await inTime(placeOf(url, reach), signal);
    const response = await inTime(reach.open(url, place, asked.accept, signal), signal);
    response.on("error", () => {});
    try {
      const status = response.statusCode ?? 0;
      const next = [301, 302, 303, 307, 308].includes(status) ? response.headers.location : undefined;
      if (next === undefined) return { url, status, type: response.headers["content-type"] ?? "", body: status === 200 ? await inTime(bodyOf(response, asked), signal) : Buffer.alloc(0) };
      if (hops === REDIRECTS) throw new Refused("it leads nowhere");
      url = readable(next, url);
    } finally {
      response.destroy();
    }
  }
}
