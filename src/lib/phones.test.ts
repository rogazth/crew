import { expect, test } from "vitest";
import { phoneTrouble } from "./phones";
import type { PhoneStatus } from "./protocol";

const status: PhoneStatus = { on: true, ready: true, busy: false, address: null, account: null, needs: null, problem: null };

test("what keeps them out is said only once they could get in", () => {
  expect(phoneTrouble(status)).toBeNull();
  expect(phoneTrouble({ ...status, on: false, ready: false, needs: { kind: "start" } })).toBeNull();
  expect(phoneTrouble({ ...status, ready: false, needs: { kind: "https", url: null } })).toBe("HTTPS is off");
  expect(phoneTrouble({ ...status, ready: false, problem: "listener already exists" })).toBe("Can’t connect");
  expect(phoneTrouble({ ...status, ready: false, busy: true })).toBeNull();
});
