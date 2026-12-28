import { beforeEach, expect, it, vi } from "vitest";
import type { Session } from "../lib/types";

const fake = vi.hoisted(() => ({ chat: { status: "loading", rows: [] as string[], working: false, more: false }, unsaid: {} as Record<string, unknown> }));
vi.mock("./transcripts", () => ({ chatOf: () => fake.chat }));
vi.mock("./unsaid", () => ({ unsaidNow: (id: string) => fake.unsaid[id] }));
vi.mock("./browserAccess", () => ({}));
vi.mock("./drafts", () => ({}));
vi.mock("./sessions", () => ({}));

const { isNew } = await import("./fresh");
/** A session as crewd 0.13.1 lists it: with no last message, and one from before it counted how far it got. */
const old = { id: "s", kind: "terminal", status: "idle", cursor: 0, createdAt: 1, updatedAt: 9 } as Session;

beforeEach(() => {
  fake.chat = { status: "loading", rows: [], working: false, more: false };
  fake.unsaid = {};
});

it("in doubt something was said, until its transcript says that nothing was", () => {
  expect(isNew(old)).toBe(false);
  fake.chat.status = "failed";
  expect(isNew(old)).toBe(false);
  fake.chat.status = "ready";
  expect(isNew(old)).toBe(true);
  fake.chat.rows = ["one"];
  expect(isNew(old)).toBe(false);
});

it("is sure at once of one that was never touched, and of this window's own", () => {
  expect(isNew({ ...old, updatedAt: old.createdAt })).toBe(true);
  expect(isNew({ ...old, updatedAt: old.createdAt, cursor: 3 })).toBe(false);
  fake.unsaid.s = {};
  expect(isNew(old)).toBe(true);
});
