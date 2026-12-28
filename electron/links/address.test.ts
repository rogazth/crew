import { expect, test } from "vitest";
import { isPublicAddress } from "./address";

test("a place of the web is one, of either kind", () => {
  for (const address of ["140.82.121.4", "1.1.1.1", "100.63.255.255", "100.128.0.1", "172.15.0.1", "172.32.0.1", "2606:4700:4700::1111", "2a00:1450:4001:80b::200e"])
    expect(isPublicAddress(address, []), address).toBe(true);
});

test.each([
  ["this computer", ["127.0.0.1", "127.9.9.9", "0.0.0.0", "::1", "::"]],
  ["a home's network", ["10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "fd00::1", "fc00::1"]],
  ["next to it, where clouds keep their keys", ["169.254.169.254", "fe80::1", "fe80::1%eth0"]],
  ["a tailnet", ["100.64.0.0", "100.100.100.100", "100.127.255.255", "fd7a:115c:a1e0::53"]],
  ["many at once, or nobody", ["224.0.0.1", "255.255.255.255", "240.0.0.1", "ff02::1", "192.0.2.1", "2001:db8::1"]],
  ["IPv4 inside IPv6", ["::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:8.8.8.8", "::127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:0:4136:e378:8000:63bf:3fff:fdd2"]],
  ["no address", ["", "localhost", "127.1", "0x7f000001", "2130706433", "8.8.8.8:80", "[::1]"]],
])("not one of the web: %s", (_, addresses) => {
  for (const address of addresses) expect(isPublicAddress(address, []), address).toBe(false);
});

test("a network this computer is in is not the web, though its addresses are public", () => {
  const own = ["2a02:1234:5678:1::7/64", "81.2.69.10/24"];
  expect(isPublicAddress("2a02:1234:5678:1::99", own)).toBe(false);
  expect(isPublicAddress("2a02:1234:5678:2::99", own)).toBe(true);
  expect(isPublicAddress("81.2.69.200", own)).toBe(false);
  expect(isPublicAddress("81.2.70.200", own)).toBe(true);
});
