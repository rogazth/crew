import { expect, it } from "vitest";
import { compose, KINDS, type Kind } from "./compose";

const every = Array.from({ length: 2 ** KINDS.length }, (_, bits) => KINDS.filter((_, at) => bits & (1 << at)));

it("leaves no hole, whichever cards there are", () => {
  for (const kinds of every) {
    const spans = compose(kinds);
    let room = 12;
    for (const kind of kinds) {
      expect(spans[kind], `${kind} of ${kinds.join()}`).toBeLessThanOrEqual(room);
      room = room - spans[kind]! || 12;
    }
    expect(room, kinds.join()).toBe(12);
  }
});

it("has all five in two rows, of two widths", () => {
  expect(compose(KINDS)).toEqual({ waiting: 6, away: 6, files: 6, coming: 3, usage: 3 } satisfies Record<Kind, number>);
});
