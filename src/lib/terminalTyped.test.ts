import { beforeEach, describe, expect, it } from "vitest";
import { lineOf, typed, Typing, type Unsent } from "./terminalTyped";

let at = 0;
let got = "";
let said: Unsent[] = [];
let answers: (() => void)[] = [];
let typing: Typing;

const type = (text: string, shown = true) => typing.type(typed(text, shown));
const answered = async () => {
  answers.splice(0).forEach((answer) => answer());
  for (let turns = 0; turns < 5; turns++) await Promise.resolve();
};

beforeEach(() => {
  [at, got, said, answers] = [0, "", [], []];
  typing = new Typing(
    (bytes) => (got += new TextDecoder().decode(bytes)),
    () => new Promise<void>((resolve) => answers.push(resolve)),
    (what) => said.push(what),
    () => at,
  );
});

describe("what is typed over a link that drops", () => {
  it("goes when all before it is there, in one piece", async () => {
    type("ls");
    await answered();
    typing.away();
    type(" -l");
    type("a");
    expect(got).toBe("ls");
    typing.back();
    expect(got).toBe("ls -la");
    expect(said).toEqual([]);
  });

  it("is let go whole when a part may be lost, and said", () => {
    type("BBBB");
    typing.away();
    at = 1000;
    type("CCCC");
    typing.back();
    expect(got).toBe("BBBB");
    expect(said).toEqual([{ words: "BBBBCCCC", maybe: true }]);
  });

  it("goes on being let go until the hands stop, and then goes at once", () => {
    type("rm -rf /tmp");
    typing.away();
    at = 1000;
    type("/");
    typing.back();
    at = 1200;
    type("old");
    type("\r");
    expect(got).toBe("rm -rf /tmp");
    expect(said.at(-1)).toEqual({ words: "rm -rf /tmp/old", maybe: true });
    at = 3000;
    type("ls");
    expect(got).toBe("rm -rf /tmpls");
  });

  it("goes at once for who had stopped before it came back", () => {
    type("a");
    typing.away();
    at = 5000;
    typing.back();
    type("b");
    expect(got).toBe("ab");
    expect(said).toHaveLength(1);
  });

  it("asks once at a time, and again for what came after", async () => {
    type("a");
    type("b");
    expect(answers).toHaveLength(1);
    await answered();
    expect(answers).toHaveLength(1);
    await answered();
    typing.away();
    typing.back();
    expect(said).toEqual([]);
  });

  it("takes no answer from the connection before", async () => {
    type("a");
    typing.away();
    typing.back();
    type("b");
    const [old] = answers.splice(0, 1);
    old!();
    await Promise.resolve();
    typing.away();
    typing.back();
    expect(said).toHaveLength(2);
  });

  it("says nothing of what the terminal answers by itself", () => {
    type("\x1b[14;1R", false);
    type("\x1b[<0;3;4M", false);
    typing.away();
    type("ls");
    typing.back();
    expect(said).toEqual([]);
    expect(got.endsWith("ls")).toBe(true);
  });

  it("never says what a program may hide", () => {
    type("sudo ls\r");
    type("hunter2", false);
    typing.away();
    typing.back();
    expect(said).toEqual([{ words: null, maybe: true }]);
  });

  it("lets go of more than a person types", () => {
    typing.away();
    type("x".repeat(70_000));
    typing.back();
    expect(got).toBe("");
    expect(said).toEqual([{ words: null, maybe: false }]);
  });
});

it("reads a line as it was left", () => {
  expect(lineOf("lss\x7f -l\r")).toBe("ls -l");
  expect(lineOf("\x1b[200~git push\x1b[201~")).toBe("git push");
  expect(lineOf("sudo ls\rhunter2")).toBeNull();
  expect(lineOf("a\x1b[Db")).toBeNull();
  expect(lineOf("x".repeat(61))).toBeNull();
  expect(lineOf("\r")).toBeNull();
});
