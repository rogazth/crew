import { describe, expect, it } from "vitest";
import type { ProcessRun } from "./protocol";
import { BLANK_SERVICE, endSaid, envAgain, formOfService, readEnv, serviceProblem, serviceSaid, specChanges, specOf, standingOf, type Service } from "./services";

const run = (over: Partial<ProcessRun>) => ({ worktree: null, state: "running", exitCode: null, restarts: 0, env: {}, ...over }) as ProcessRun;
const service = (over: Partial<Service>) => ({ id: "s", envId: "local", name: "Web", command: "npm run dev", cwd: "", env: {}, autoRestart: false, runs: [], ...over }) as Service;

describe("how a run stands", () => {
  it.each([
    [undefined, "stopped"],
    [run({}), "running"],
    [run({ state: "starting" }), "starting"],
    [run({ state: "starting", restarts: 2 }), "restarting"],
    [run({ state: "exited", exitCode: 0 }), "stopped"],
    [run({ state: "exited", exitCode: 1 }), "failed"],
    [run({ state: "exited" }), "failed"],
    [run({ state: "crashed", exitCode: 1 }), "failed"],
  ] as const)("%o is %s", (one, standing) => expect(standingOf(one)).toBe(standing));

  it("shows what was asked for before its machine answers", () => {
    expect(standingOf(undefined, "start")).toBe("starting");
    expect(standingOf(run({ state: "exited", exitCode: 1 }), "start")).toBe("starting");
    expect(standingOf(run({}), "start")).toBe("running");
    expect(standingOf(run({}), "restart")).toBe("restarting");
    expect(standingOf(run({}), "stop")).toBe("stopping");
    expect(standingOf(run({ state: "starting", restarts: 3 }), "stop")).toBe("stopping");
    expect(standingOf(run({ state: "exited", exitCode: 1 }), "stop")).toBe("failed");
  });
});

describe("what is said of it", () => {
  const said = (...runs: ProcessRun[]) => serviceSaid(runs.map((one) => ({ place: one.worktree, run: one, standing: standingOf(one) })), () => "payments");

  it("says where only when it is not the main folder", () => {
    expect(said()).toEqual({ text: "Stopped", failed: false });
    expect(said(run({}))).toEqual({ text: "Running", failed: false });
    expect(said(run({ worktree: "/w/payments" }))).toEqual({ text: "Running in payments", failed: false });
    expect(said(run({}), run({ worktree: "/w/payments" }))).toEqual({ text: "Running in 2 places", failed: false });
  });

  it("says a failure before anything else", () => {
    expect(said(run({}), run({ worktree: "/w/payments", state: "exited", exitCode: 1 }))).toEqual({ text: "Ended with an error (code 1) in payments", failed: true });
  });

  it("says one that falls again and again is started again", () => {
    expect(said(run({ state: "starting", restarts: 2, exitCode: 1 }))).toEqual({ text: "Ended with an error (code 1), starting again", failed: true });
    expect(said(run({ state: "starting", restarts: 2, exitCode: 0 }))).toEqual({ text: "Ended, starting again", failed: false });
    expect(said(run({ state: "starting" }))).toEqual({ text: "Starting", failed: false });
  });

  it("tells one that ended well from one that was stopped", () => {
    expect(said(run({ state: "exited", exitCode: 0 }))).toEqual({ text: "Ended", failed: false });
    expect(said(run({ state: "stopped" }))).toEqual({ text: "Stopped", failed: false });
  });

  it("puts a code in words", () => {
    expect(endSaid({ state: "exited", exitCode: 127 })).toBe("Command not found (code 127)");
    expect(endSaid({ state: "exited", exitCode: null })).toBe("Ended by the system");
    expect(endSaid({ state: "crashed", exitCode: 1 })).toBe("Ended with an error (code 1), again and again");
    expect(endSaid({ state: "crashed", exitCode: 0 })).toBe("Ended, again and again");
  });
});

describe("its variables", () => {
  it("reads them as an env file", () => {
    expect(readEnv('PORT=3000\n\n# a note\nexport NAME = "two words"\nEMPTY=\nURL=http://a.b/?c=d')).toEqual({
      env: { PORT: "3000", NAME: "two words", EMPTY: "", URL: "http://a.b/?c=d" },
      line: null,
    });
  });

  it.each([
    ["quotes", '"hi"'],
    ["single quotes", "'hi'"],
    ["one quote", `it's "`],
    ["quotes in quotes", `'"hi"'`],
    ["spaces around it", "  two words\t"],
    ["equals signs", "a=b==c"],
    ["a hash", "#fff # not a note"],
    ["nothing", ""],
    ["a backslash", "C:\\new\\"],
    ["a backslash in quotes", '"C:\\new"'],
    ["several lines", '-----BEGIN-----\n a\\nb "c"\r\n\n#d\nE=1\n'],
    ["other breaks", "a\u2028b\u2029"],
    ["its own words", "$HOME `x` ${y}"],
  ])("gives back a value with %s as it was", (_what, value) => {
    const env = { BEFORE: "1", VALUE: value, "npm_config.a-b": "2" };
    // As a text field holds it: it knows one kind of line break.
    const field = formOfService(service({ env })).env.replace(/\r\n?/g, "\n");
    expect(readEnv(field)).toEqual({ env, line: null });
    expect(readEnv(`${field}\nADDED=1`).env).toEqual({ ...env, ADDED: "1" });
  });

  it("names the line that is not one", () => {
    expect(readEnv("A=1\nnot this").line).toBe(2);
    expect(serviceProblem({ ...BLANK_SERVICE, name: "Web", command: "run", env: "1A=2" })).toBe("Write line 1 of the environment as NAME=value");
  });

  it("starts a run again with its own, and only when they are its own", () => {
    const web = service({ env: { PORT: "3000" } });
    expect(envAgain(web, run({ env: { PORT: "3000" } }))).toBeUndefined();
    expect(envAgain(web, run({ env: { PORT: "3001" } }))).toEqual({ PORT: "3001" });
  });
});

describe("its form", () => {
  it("goes there and back", () => {
    const web = service({ cwd: "app", env: { A: "1", B: "two words" }, autoRestart: true });
    expect(specOf(formOfService(web))).toEqual({ name: "Web", command: "npm run dev", cwd: "app", env: { A: "1", B: "two words" }, autoRestart: true });
  });

  it("sends only what was changed", () => {
    const was = formOfService(service({ env: { A: "1" } }));
    expect(specChanges(was, { ...was, name: "Site ", restarts: true })).toEqual({ name: "Site", autoRestart: true });
  });
});
