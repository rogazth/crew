import { expect, it } from "vitest";
import type { Block } from "./blocks";
import { quickAsk } from "./quickAsk";

const permission = (name: string, input: object, text = ""): Block => ({ id: "1", role: "approval", text, approval: { requestId: 1, name, input } }) as Block;
const question = (questions: object[]): Block => ({ id: "1", role: "question", text: "", question: { requestId: 1, questions } }) as Block;
const words = (block: Block) => quickAsk(block)!.answers.map(({ word }) => word);

it("answers a command of one line with a press, and leaves a longer one for its chat", () => {
  expect(quickAsk(permission("Bash", { command: "npm publish --tag beta", description: "Publish it" }))).toMatchObject({ title: "Run a command", detail: "npm publish --tag beta", code: true });
  expect(words(permission("Bash", { command: "npm publish" }))).toEqual(["Deny", "Allow"]);
  expect(words(permission("Bash", { command: "npm test\nnpm publish" }))).toEqual([]);
});

it("offers no answer to what has more to read than it shows", () => {
  expect(words(permission("Edit", { file_path: "/a/b.ts", old_string: "a", new_string: "b" }))).toEqual([]);
  expect(words(permission("mcp__mail__send_email", { to: "ana@example.com", subject: "Friday" }))).toEqual([]);
  expect(quickAsk(permission("mcp__mail__send_email", { to: "ana@example.com" }))).toMatchObject({ detail: "To: ana@example.com" });
});

it("gives a question its choices when they are few and short", () => {
  const options = [{ label: "Friday", description: "With the newsletter" }, { label: "Monday" }];
  expect(quickAsk(question([{ question: "When does it go out?", options }]))?.answers[0]).toEqual({ word: "Friday", about: "With the newsletter", reply: { answers: { "When does it go out?": "Friday" } } });
  expect(words(question([{ question: "When?", options, multiSelect: true }]))).toEqual([]);
  expect(words(question([{ question: "When?", options }, { question: "Who?", options }]))).toEqual([]);
  expect(words(question([{ question: "When?", options: [{ label: "On Friday, once the newsletter is out" }] }]))).toEqual([]);
  expect(words(question([{ question: "What is it called?", options: [] }]))).toEqual([]);
});
