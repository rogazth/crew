import { expect, test } from "vitest";
import { isPhoneId, phonesIn, phoneTrouble, removalOf } from "./phones";
import type { PhoneStatus } from "./protocol";
import type { TailscaleDevice } from "./remotes";

const device = (host: string, os: string, ip: string, online = true): TailscaleDevice => ({ host, dns: `${host}.ts.net`, ip, os, online, self: false, relay: false, reason: null });
const status: PhoneStatus = { on: true, ready: true, busy: false, address: null, account: null, needs: null, problem: null };

test("the phones are those of Tailscale, by their system", () => {
  const found = phonesIn([device("tower", "linux", "100.1.1.1"), device("anas-iphone", "iOS", "100.1.1.2", false), device("pixel", "android", "100.1.1.3"), device("tv", "tvOS", "100.1.1.4")]);
  expect(found.map(({ name, kind, on }) => [name, kind, on])).toEqual([
    ["anas-iphone", "ios", false],
    ["pixel", "android", true],
  ]);
  expect(found.every(({ id }) => isPhoneId(id))).toBe(true);
});

test("what keeps them out is said only once they could get in", () => {
  expect(phoneTrouble(status)).toBeNull();
  expect(phoneTrouble({ ...status, on: false, ready: false, needs: { kind: "start" } })).toBeNull();
  expect(phoneTrouble({ ...status, ready: false, needs: { kind: "https", url: null } })).toBe("HTTPS is off");
  expect(phoneTrouble({ ...status, ready: false, problem: "listener already exists" })).toBe("Can’t connect");
  expect(phoneTrouble({ ...status, ready: false, busy: true })).toBeNull();
});

test("taking one out says that the others go with it", () => {
  const [ana, pixel] = phonesIn([device("anas-iphone", "iOS", "100.1.1.2"), device("pixel", "android", "100.1.1.3")]);
  expect(removalOf([ana!], ana!).question).toBe("Remove anas-iphone?");
  expect(removalOf([ana!, pixel!], ana!)).toMatchObject({ question: "Remove all your phones?", fact: expect.stringContaining("anas-iphone and pixel can’t") });
});
