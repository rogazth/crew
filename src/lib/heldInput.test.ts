import { describe, expect, it } from "vitest";
import { heldInput } from "./heldInput";

const terminal = () => {
  const sent: string[] = [];
  return { sent, input: heldInput((data) => void sent.push(data)) };
};

describe("what is typed into a terminal before it is up", () => {
  it("waits and goes whole and in order, after what the terminal was opened to run", () => {
    const { sent, input } = terminal();
    const start = input.starting();
    for (const key of "rm -rf build\r") input.type(key);
    expect(sent).toEqual([]);
    start.up("cd app\r");
    expect(sent.join("")).toBe("cd app\rrm -rf build\r");
    input.type("x");
    expect(sent.at(-1)).toBe("x");
  });

  it("is forgotten when the terminal can't start, and never reaches the next one", () => {
    const { sent, input } = terminal();
    const start = input.starting();
    input.type("rm -rf ");
    start.failed();
    input.type("build\r");
    const again = input.starting();
    input.type("ls\r");
    again.up();
    expect(sent).toEqual(["ls\r"]);
  });

  it("goes to the process that is starting now, not to one it replaced", () => {
    const { sent, input } = terminal();
    const first = input.starting();
    input.type("old");
    input.ended();
    input.type("lost");
    const second = input.starting();
    input.type("new");
    first.up("agent");
    first.failed();
    expect(sent).toEqual([]);
    second.up();
    expect(sent).toEqual(["new"]);
  });
});
