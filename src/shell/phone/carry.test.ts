import { describe, expect, test } from "vitest";
import { claim, goes, PACE, paceOf, placed, speedOf, traced, type Trace } from "./carry";

const WIDTH = 390;

describe("whose the finger is", () => {
  test("across, to the right, it is the screen's", () => expect(claim(9, 3)).toBe("screen"));
  test("down, or more down than across, it is the page's", () => {
    expect(claim(0, 10)).toBe("page");
    expect(claim(6, -8)).toBe("page");
    expect(claim(7, 7)).toBe("page");
  });
  test("to the left there is nothing to carry", () => expect(claim(-12, 0)).toBe("page"));
  test("it is nobody's until it moves", () => expect(claim(0, 0)).toBeNull());
});

describe("how fast it was let go", () => {
  const way = (...points: [at: number, x: number][]) => points.reduce<Trace[]>((all, [at, x]) => traced(all, { at, x }), []);
  test("by the last of its way alone", () => expect(speedOf(way([0, 0], [100, 10], [150, 60], [180, 90]), 185)).toBe(1));
  test("nothing, if it had stopped", () => expect(speedOf(way([0, 0], [50, 200]), 300)).toBe(0));
  test("less than nothing on its way back", () => expect(speedOf(way([0, 200], [50, 150]), 55)).toBe(-1));
  test("nothing for a finger that did not move", () => {
    expect(speedOf([], 10)).toBe(0);
    expect(speedOf(way([5, 20]), 10)).toBe(0);
  });
});

describe("whether it goes", () => {
  test("by how far it is", () => {
    expect(goes(200, 0, WIDTH)).toBe(true);
    expect(goes(150, 0, WIDTH)).toBe(false);
  });
  test("by how fast it was going, however near", () => expect(goes(45, 0.6, WIDTH)).toBe(true));
  test("a slow start does not", () => expect(goes(45, 0.2, WIDTH)).toBe(false));
  test("who changed their mind stays, however far it is", () => expect(goes(330, -0.3, WIDTH)).toBe(false));
  test("a hand that shakes has not changed its mind", () => expect(goes(300, -0.05, WIDTH)).toBe(true));
  test("in its place there is nothing to let go of", () => expect(goes(0, 3, WIDTH)).toBe(false));
});

describe("how it goes on by itself", () => {
  const start = ({ easing }: { easing: string }) => {
    const [x, y] = easing.match(/[\d.]+/g)!.map(Number);
    return y! / x!;
  };
  test("as any other, from still and with all of the way left", () => expect(paceOf(WIDTH, 0, WIDTH)).toEqual(PACE));
  test("the less there is left, the sooner", () => expect(paceOf(60, 0, WIDTH).duration).toBeLessThan(paceOf(300, 0, WIDTH).duration));
  test("it starts as fast as the finger went", () => {
    const [left, speed] = [250, 2];
    const pace = paceOf(left, speed, WIDTH);
    expect((start(pace) * left) / pace.duration).toBeCloseTo(speed, 1);
  });
  test("however fast that was", () => {
    const pace = paceOf(300, 12, WIDTH);
    expect(pace.duration).toBe(140);
    expect(start(pace)).toBeLessThanOrEqual(5);
  });
});

test("the one under is moved a little and dark while it is covered, and in its place once it is not", () => {
  expect(placed(0)).toEqual({ over: "translateX(0.000%)", under: "translateX(-30.000%)", dim: "1.0000" });
  expect(placed(1)).toEqual({ over: "translateX(100.000%)", under: "translateX(0.000%)", dim: "0.0000" });
});
