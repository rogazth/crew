import { expect, it } from "vitest";
import type { Block } from "../../../lib/blocks";
import { endOf } from "./end";

const permission = (decided?: "allow" | "deny"): Block => ({ id: "a", role: "approval", text: "ls", at: 5, approval: { requestId: 1, name: "Bash", input: { command: "ls" }, ...(decided && { decided }) } });
const question = (more: object = {}): Block => ({ id: "q", role: "question", text: "", at: 5, question: { requestId: 1, questions: [{ question: "Which?", header: "", multiSelect: false, options: [] }], ...more } });

it("waits until it is answered, here or anywhere", () => {
  expect(endOf(permission(), null)).toBeNull();
  expect(endOf(permission(), { reply: { decision: "always" }, at: 9 })).toEqual({ what: "Run ls", said: "Always allowed", ok: true, at: 9 });
  expect(endOf(permission("deny"), null)).toEqual({ what: "Run ls", said: "Denied", ok: false, at: 5 });
});

it("says what was answered, or that nothing was", () => {
  expect(endOf(question(), null)).toBeNull();
  expect(endOf(question(), { reply: { answers: { "Which?": "This" } }, at: 9 })).toMatchObject({ what: "Which?", said: "This", ok: true });
  expect(endOf(question(), { reply: { answers: null }, at: 9 })).toMatchObject({ said: "Not answered", ok: false });
  expect(endOf(question({ dismissed: true }), null)).toMatchObject({ said: "Not answered", ok: false });
});

it("says how a change ended, whoever ended it", () => {
  const change = (state: "pending" | "applied" | "stale"): Block => ({ id: "c", role: "system", text: "", confirm: { id: "1", kind: "workspaceRules", action: "add", body: "x", state } });
  expect(endOf(change("pending"), null)).toBeNull();
  expect(endOf(change("pending"), { reply: { apply: false }, at: 9 })).toMatchObject({ what: "Save a workspace rule", said: "Not saved", ok: false });
  expect(endOf(change("stale"), { reply: { apply: true }, at: 9 })).toMatchObject({ said: "Changed meanwhile", ok: false });
});
