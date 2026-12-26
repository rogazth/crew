import { expect, test } from "vitest";
import { hasWords, memoriesOf } from "./memory";
import type { Rule } from "./protocol";

const rule = (id: string, body: string, origin?: Rule["origin"], createdAt?: number): Rule => ({ id, body, ...(origin && { origin }), ...(createdAt && { createdAt }) });

test("what was told and what was learned are apart, the last first", () => {
  const { told, learned } = memoriesOf([rule("m1", "a", "user", 1), rule("m2", "b", "learned", 2), rule("m3", "c", "user", 3), rule("m4", "d", "dreaming", 4)]);
  expect(told.map(({ id }) => id)).toEqual(["m3", "m1"]);
  expect(learned.map(({ id }) => id)).toEqual(["m4", "m2"]);
});

test("an older crewd says neither who nor when: all was told, the last made first", () => {
  const { told, learned } = memoriesOf([rule("m1", "a"), rule("m2", "b")]);
  expect(told.map(({ id }) => id)).toEqual(["m2", "m1"]);
  expect(learned).toEqual([]);
});

test("it is found by its words, in any order, without their accents", () => {
  expect(hasWords("Marta packs the orders on Tuesdays", "tues marta")).toBe(true);
  expect(hasWords("El café cierra los lunes", "cafe LUNES")).toBe(true);
  expect(hasWords("El café cierra los lunes", "cafe martes")).toBe(false);
  expect(hasWords("anything", "  ")).toBe(true);
});
