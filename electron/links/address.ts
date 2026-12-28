import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";

/** What of IPv4 is not a place of the web: this computer, a home's or a tailnet's network, what is kept for tests, and what is for many at once. */
const V4_KEPT = [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24",
  "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
]; // prettier-ignore
/** Of IPv6 only this is given out, but for the parts below: it leaves out ::1, fc00::/7 (a tailnet's is there), fe80::/10, and IPv4 inside IPv6. */
const V6_GIVEN = "2000::/3";
const V6_KEPT = ["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"];

function listOf(ranges: readonly string[]): BlockList {
  const list = new BlockList();
  for (const range of ranges) {
    const [network, bits] = range.split("/") as [string, string];
    list.addSubnet(network, Number(bits), network.includes(":") ? "ipv6" : "ipv4");
  }
  return list;
}
const v4Kept = listOf(V4_KEPT);
const v6Given = listOf([V6_GIVEN]);
const v6Kept = listOf(V6_KEPT);

/** The networks this computer is in now. At home one of IPv6 has addresses as public as any, and what is in it is still the home's. */
const ownNetworks = (): string[] =>
  Object.values(networkInterfaces())
    .flatMap((all) => all ?? [])
    .flatMap(({ cidr }) => (cidr && !cidr.endsWith("/0") ? [cidr] : []));

/** Whether an address is somewhere on the web, and neither this computer nor any network it is in. What cannot be told is not. */
export function isPublicAddress(address: string, own: readonly string[] = ownNetworks()): boolean {
  const kind = address.includes("%") ? 0 : isIP(address);
  if (kind === 0) return false;
  const family = kind === 4 ? "ipv4" : "ipv6";
  if (kind === 4 ? v4Kept.check(address, family) : !v6Given.check(address, family) || v6Kept.check(address, family)) return false;
  return !listOf(own).check(address, family);
}
