import { isLoopbackHost } from "./url.ts";

/**
 * How near a host is to this computer: `web`, anywhere; `home`, on the network it is in; `own`, the computer itself, or a machine of the
 * person's that goes by a `*.localhost` name here. A page reaches what is nearer than itself only if the person lets it.
 */
export type Space = "web" | "home" | "own";

const NEAR: Record<Space, number> = { web: 0, home: 1, own: 2 };
export const isNearer = (one: Space, other: Space): boolean => NEAR[one] > NEAR[other];

/** Names only a network of one's own answers to. */
const HOME_NAME = /\.(?:local|internal|home\.arpa)$/;

function v4Space(address: string): Space {
  const [a = 0, b = 0] = address.split(".").map(Number);
  // 0.0.0.0 is this computer too, to whoever connects to it.
  if (a === 127 || a === 0) return "own";
  const home = a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128);
  return home ? "home" : "web";
}

/** An IPv6 address as a URL writes it: in lower case, with the longest run of zeros cut. */
function v6Space(address: string): Space {
  if (address === "::1" || address === "::") return "own";
  // One of IPv4 inside another: ::ffff:7f00:1, 64:ff9b::7f00:1.
  const inside = /^(?:::ffff:|64:ff9b::)(?:([0-9a-f]{1,4}):)?([0-9a-f]{1,4})$/.exec(address);
  if (inside) {
    const [high, low] = [parseInt(inside[1] ?? "0", 16), parseInt(inside[2]!, 16)];
    return v4Space([high >> 8, high & 255, low >> 8, low & 255].join("."));
  }
  const dotted = /^(?:::ffff:|64:ff9b::)(\d+(?:\.\d+){3})$/.exec(address);
  if (dotted) return v4Space(dotted[1]!);
  return /^f[cd]|^fe[89a-f]/.test(address) ? "home" : "web";
}

export const spaceOfAddress = (address: string): Space => (address.includes(":") ? v6Space(address.toLowerCase()) : v4Space(address));

/** What a URL's host says of itself. Null for a name: only its addresses say. */
export function spaceOfHost(hostname: string): Space | null {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (isLoopbackHost(host)) return "own";
  if (host.startsWith("[")) return v6Space(host.slice(1, -1));
  if (/^\d+(?:\.\d+){3}$/.test(host)) return v4Space(host);
  if (HOME_NAME.test(host) || !host.includes(".")) return "home";
  return null;
}
