import { describe, expect, it, vi } from "vitest";
import { frameIn } from "./clipboard-guard";
import { plainName, runsWhenOpened } from "./file-names";

vi.mock("electron", () => ({ clipboard: {}, ClipboardItem: class {} }));

describe("the name of a file from the web", () => {
  it.each([
    ["report.pdf", "report.pdf"],
    ["photo.png                      .desktop", "photo.png.desktop"],
    ["photo.png\u00a0\u2003\u3000.command", "photo.png.command"],
    ["  a   b .txt  ", "a b.txt"],
    ["invoice\u202Efdp.sh", "invoicefdp.sh"],
    ["a\u200b.app", "a.app"],
    [".bashrc", "bashrc"],
    ["../../up.txt", "up.txt"],
    ["C:\\x\\y.txt", "C:_x_y.txt"],
    ["setup.exe. . .", "setup.exe"],
    ["setup.command _", "setup.command"],
    ["\u202e", "download"],
    ["r\u00e9sum\u00e9 \u65e5\u672c.pdf", "r\u00e9sum\u00e9 \u65e5\u672c.pdf"],
  ])("%j is %j", (name, plain) => expect(plainName(name)).toBe(plain));

  it("says which run when they are opened, by what they end in as it reads", () => {
    for (const name of ["a.command", "a.APP", "a.desktop", "a.scpt", "a.terminal", "a.exe", "a.dmg", "photo.png   .desktop", "x.pdf\u200b.sh "]) expect(runsWhenOpened(plainName(name)), name).toBe(true);
    for (const name of ["a.pdf", "a.csv", "a.zip", "command", "a.html", "desktop.png"]) expect(runsWhenOpened(plainName(name)), name).toBe(false);
  });
});

it("reads whose frame a copy is out of what Chromium writes beside it", () => {
  const bytes = Buffer.from("14000000060000008877665544332211ffeeddccbbaa9900", "hex");
  expect(frameIn(bytes)).toBe("11223344556677880099AABBCCDDEEFF");
  expect(frameIn(bytes.subarray(0, 20))).toBeNull();
});
