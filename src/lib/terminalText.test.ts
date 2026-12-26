import { describe, expect, it } from "vitest";
import { clipboardWrite, cleanTitle, pathInTitle, folderName, folderSaid, linesIn, movesFolder, canType, withoutHidden, onlyLeaves, pasteable, pathsToType, programIn } from "./terminalText";

it("types files so that a shell reads them back whole", () => {
  expect(pathsToType(["/a/b.png"])).toBe("/a/b.png ");
  expect(pathsToType(["/a/My trip.png", "/a/it's.txt"])).toBe(`'/a/My trip.png' '/a/it'\\''s.txt' `);
  expect(pathsToType(["/a/$(rm -rf ~)"])).toBe("'/a/$(rm -rf ~)' ");
});

it("pastes no character that acts", () => {
  expect(pasteable("ls\x1b[201~\x07\tok\r\n")).toBe("ls[201~\tok\r\n");
});

it("counts the lines that would run", () => {
  expect(linesIn("ls")).toBe(1);
  expect(linesIn("ls\n")).toBe(1);
  expect(linesIn("a\r\nb\nc\n")).toBe(3);
});

it("takes a clipboard that is written, and never says what is in it", () => {
  expect(clipboardWrite(`c;${btoa("hi")}`)).toBe("hi");
  for (const data of ["c;?", "c;", "nothing", "c;%%%"]) expect(clipboardWrite(data)).toBeNull();
});

describe("a tab's name", () => {
  it("has nothing that hides or turns around", () => {
    expect(cleanTitle("vim \u202Etxt.exe\u2066 \x07a\n b")).toBe("vim txt.exe a b");
    expect(cleanTitle("👩‍💻 dev")).toBe("👩‍💻 dev");
    expect(cleanTitle("x".repeat(200))).toHaveLength(81);
  });
  it("is the folder the shell says", () => {
    expect(pathInTitle("me@mac: ~/Trips/Lisbon")).toBe("~/Trips/Lisbon");
    expect(pathInTitle("me@mac:~")).toBe("~");
    expect(pathInTitle("/")).toBe("/");
    expect(pathInTitle("zsh")).toBeNull();
    expect(folderName("~/Trips/Lisbon/")).toBe("Lisbon");
    expect(folderName("/home/me", "/home/me")).toBe("~");
    expect(folderSaid("file://mac/home/me/My%20trip")).toBe("/home/me/My trip");
    expect(folderSaid("http://mac/home")).toBeNull();
  });
  it("is the program in the line", () => {
    expect(programIn("npm run dev")).toBe("npm");
    expect(programIn("sudo -E PORT=3 /usr/bin/htop -d 5")).toBe("htop");
    expect(programIn("make && npm run dev")).toBeNull();
    expect(programIn("ls | less")).toBeNull();
    expect(programIn("$(x)")).toBeNull();
    expect(programIn("  ")).toBeNull();
  });
});

it("knows a line that moves, and one that only leaves", () => {
  expect(movesFolder("mkdir a && cd a")).toBe(true);
  expect(movesFolder("echo cd")).toBe(false);
  expect(onlyLeaves(" exit ")).toBe(true);
  expect(onlyLeaves("exit 3")).toBe(false);
});

it("finds what shows nothing or turns the rest around, and leaves what is written with it", () => {
  expect(withoutHidden("echo good\u200b\u202e ; rm x")).toBe("echo good ; rm x");
  expect(withoutHidden("a\u200db\ufeff")).toBe("ab");
  for (const text of ["ls -la\t| x\n", "👩‍💻 👩🏽‍💻 ❤️", "می\u200cخواهم", "क्\u200dष"]) expect(withoutHidden(text)).toBe(text);
});

it("types no name that would press a key", () => {
  expect(canType("/a/it's $(x) \u202e.txt")).toBe(true);
  for (const name of ["a\nb", "a\x15rm x\rb", "a\x1b[201~", "a\x7f"]) expect(canType(`/a/${name}`)).toBe(false);
});
