import { expect, test } from "vitest";
import { accountsOf, type OnMachine } from "./providerAccounts";

const one = (envId: string, id: string, email: string | null, more: Partial<OnMachine> = {}): OnMachine => ({
  envId,
  id,
  provider: "claude",
  own: id === "own",
  default: id === "own",
  name: "Main",
  workspaces: [],
  was: null,
  status: { signedIn: true, ...(email && { email }), plan: "max" },
  ...more,
});

test("the same account on two machines is one, and the first machine says which is the default", () => {
  const all = accountsOf([one("here", "own", "ana@acme.com", { default: false }), one("here", "b", "ana@example.com", { default: true, workspaces: ["w"] }), one("attic", "own", "Ana@acme.com")]);
  expect(all.map(({ account: { who, plan, isDefault, workspaces }, seats }) => [who, plan, isDefault, workspaces, seats.map(({ envId }) => envId)])).toEqual([
    ["ana@example.com", "Max", true, ["w"], ["here"]],
    ["ana@acme.com", "Max", false, [], ["here", "attic"]],
  ]);
});

test("a command nobody signed in to is no account, one that was left is, and an added one that is out is too", () => {
  const out = { status: { signedIn: false } };
  expect(accountsOf([one("here", "own", null, out)])).toEqual([]);
  const was = { who: "ana@acme.com", plan: "max" };
  expect(accountsOf([one("here", "own", null, { ...out, was }), one("here", "b", null, { ...out, name: "Claude Code 2" })]).map(({ account: { who, out } }) => [who, out])).toEqual([
    ["ana@acme.com", true],
    ["Claude Code 2", true],
  ]);
});

test("one plan of the person's and one of their team's are two, though the email is the same", () => {
  expect(accountsOf([one("here", "own", "ana@acme.com"), one("here", "b", "ana@acme.com", { status: { signedIn: true, email: "ana@acme.com", plan: "team" } })])).toHaveLength(2);
});

test("one that says only that it is signed in to is one on every machine", () => {
  const said = (envId: string) => one(envId, "own", null, { provider: "grok", status: { signedIn: true } });
  const [grok, ...rest] = accountsOf([said("here"), said("attic")]);
  expect(rest).toEqual([]);
  expect(grok).toMatchObject({ account: { who: null, plan: null, out: false, signsOut: false }, seats: [{ envId: "here" }, { envId: "attic" }] });
});
