import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { qrOf } from "./qr";

const drawn = (text: string) =>
  qrOf(text)!
    .map((row) => row.map(Number).join(""))
    .join("\n");
const printOf = (text: string) => createHash("sha256").update(drawn(text)).digest("hex").slice(0, 16);

// Both were read back by a decoder (jsQR), with every length from 1 to 134.
test("an address is the code a camera reads", () => {
  expect(printOf("https://box.tail1.ts.net")).toBe("a6cd645bc970a21f");
  expect(printOf("x".repeat(134))).toBe("ef6619a67a1805fe");
});

test("it is as large as its text needs, and none where it does not fit", () => {
  expect([17, 18, 53, 78, 106, 134].map((length) => qrOf("x".repeat(length))!.length)).toEqual([21, 25, 29, 33, 37, 41]);
  expect(qrOf("x".repeat(135))).toBeNull();
});
