import { expect, it } from "vitest";
import { isNearer, spaceOfAddress, spaceOfHost } from "./space";

const of = (url: string) => spaceOfHost(new URL(url).hostname);

it("knows this computer however it is written", () => {
  for (const host of ["localhost", "LOCALHOST.", "app.localhost", "devbox.localhost", "127.0.0.1", "127.9.9.9", "2130706433", "0x7f.1", "0.0.0.0", "[::1]", "[::]", "[::ffff:127.0.0.1]"]) expect([host, of(`http://${host}:3000/`)]).toEqual([host, "own"]);
});

it("knows the network it is in", () => {
  for (const host of ["10.0.0.4", "172.16.0.1", "172.31.255.1", "192.168.1.1", "169.254.169.254", "100.100.7.7", "[fd00::1]", "[fe80::1]", "[::ffff:192.168.1.1]", "printer.local", "router"]) expect([host, of(`http://${host}/`)]).toEqual([host, "home"]);
});

it("leaves the rest to the web, and a name to its addresses", () => {
  for (const host of ["8.8.8.8", "172.32.0.1", "192.169.1.1", "100.128.0.1", "[2606:4700::1111]"]) expect([host, of(`http://${host}/`)]).toEqual([host, "web"]);
  for (const host of ["example.com", "localhost.evil.com", "127.0.0.1.nip.io"]) expect(of(`http://${host}/`)).toBeNull();
  expect(spaceOfAddress("127.0.0.1")).toBe("own");
  expect(spaceOfAddress("::ffff:10.0.0.1")).toBe("home");
});

it("goes from the web to this computer", () => {
  expect(isNearer("own", "home")).toBe(true);
  expect(isNearer("home", "web")).toBe(true);
  expect(isNearer("own", "own")).toBe(false);
  expect(isNearer("web", "own")).toBe(false);
});
