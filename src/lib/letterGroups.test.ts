import { describe, expect, it } from "vitest";
import { letterRuns, messagedBy, type Slot } from "./letterGroups";
import type { Act, Ev } from "./orchestrationEvents";

const ev = (agent: string, act: Act, name = agent): Ev => ({ rowId: `${agent}-${act}-${Math.random()}`, agent, rel: "peer", act, peer: { id: agent, name } });

describe("letterRuns", () => {
  const runs = (...slots: Slot[]) => letterRuns(slots);

  it("folds two letters or more, and leaves one alone as the row it is", () => {
    expect(runs("letter", "letter", "letter")).toEqual([[0, 1, 2]]);
    expect(runs("letter", "letter")).toEqual([[0, 1]]);
    expect(runs("letter")).toEqual([]);
  });

  it("is not cut by a row that draws nothing, and is by anything the reader sees", () => {
    expect(runs("letter", "blank", "letter", "blank", "blank", "letter")).toEqual([[0, 2, 5]]);
    expect(runs("letter", "other", "letter")).toEqual([]);
    expect(runs("letter", "letter", "other", "letter")).toEqual([[0, 1]]);
    expect(runs("letter", "letter", "letter", "other", "letter", "letter", "letter", "letter")).toEqual([[0, 1, 2], [4, 5, 6, 7]]);
  });
});

describe("messagedBy", () => {
  it("one party both ways is each other, one way is who wrote to whom", () => {
    expect(messagedBy([ev("x", "out"), ev("x", "in"), ev("x", "out")]).kind).toBe("each");
    expect(messagedBy([ev("x", "out"), ev("x", "out"), ev("x", "out")]).kind).toBe("sent");
    expect(messagedBy([ev("x", "in"), ev("x", "ask"), ev("x", "brief")]).kind).toBe("got");
  });

  it("several parties are named once each, in the order they come, and the rest counted past three", () => {
    const two = messagedBy([ev("x", "out", "X"), ev("y", "in", "Y"), ev("x", "in", "X")]);
    expect(two).toMatchObject({ kind: "many", more: 0, way: "both" });
    expect(two.others.map((p) => p.name)).toEqual(["X", "Y"]);
    const three = messagedBy([ev("x", "out", "X"), ev("y", "out", "Y"), ev("z", "out", "Z")]);
    expect(three).toMatchObject({ kind: "many", more: 0, way: "out" });
    expect(three.others).toHaveLength(3);
    const five = messagedBy(["a", "b", "c", "d", "e"].map((name) => ev(name, "out", name.toUpperCase())));
    expect(five).toMatchObject({ kind: "many", more: 3, way: "out" });
    expect(five.others.map((p) => p.name)).toEqual(["A", "B"]);
  });

  it("says who wrote to whom when several wrote only to the chat's owner", () => {
    expect(messagedBy([ev("x", "in"), ev("y", "in"), ev("z", "ask")])).toMatchObject({ kind: "many", way: "in" });
  });
});
