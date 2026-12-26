import vm from "node:vm";
import { describe, expect, it } from "vitest";
import type { Place } from "../../src/lib/browser/site";
import { documentsOf, MOVED } from "./document";

type Doc = { loader: string; url: string; origin: string; global: vm.Context; ran: string[] };
let made = 0;
/** A document with a real global object of its own, that says what of an agent's ran there. */
function doc(url: string, origin = new URL(url).origin): Doc {
  const ran: string[] = [];
  const global = vm.createContext({ secret: `secret of ${origin}`, note: (what: string) => ran.push(what) });
  return { loader: `L${++made}`, url, origin, global, ran };
}

/** As much of a browser as takes these commands. `goes` says, before each, which document is there from then on. */
function browser(first: Doc, goes: (step: number) => Doc | undefined = () => undefined) {
  let now = first;
  let step = 0;
  const handles = new Map<string, { doc: Doc; value: object }>();
  const hold = (doc: Doc, value: object) => {
    const id = `${doc.loader}.${handles.size}`;
    handles.set(id, { doc, value });
    return id;
  };
  const send = async (method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    now = goes(step++) ?? now;
    const run = (code: string) => vm.runInContext(code, now.global) as unknown;
    switch (method) {
      case "Page.getFrameTree":
        return { frameTree: { frame: { id: "f", loaderId: now.loader, url: now.url } } };
      case "Page.createIsolatedWorld":
        return { executionContextId: 1 };
      case "DOM.resolveNode":
        return { object: { objectId: hold(now, now.global) } };
      case "Runtime.evaluate":
        if (params.contextId !== undefined) return { result: { value: now.origin } };
        if (params.expression === "this") return { result: { objectId: hold(now, run("this") as object) } };
        return { result: { value: run(String(params.expression)) } };
      case "Runtime.callFunctionOn": {
        const held = handles.get(String(params.objectId))!;
        if (held.doc !== now) throw new Error("Cannot find context with specified id");
        const args = (params.arguments as { value: unknown }[]).map(({ value }) => value);
        return { result: { value: (run(`(${String(params.functionDeclaration)})`) as (...args: unknown[]) => unknown).apply(held.value, args) } };
      }
      default:
        return {};
    }
  };
  return { send: send as <T>() => Promise<T>, steps: () => step };
}
const only = (origin: string) => (place: Place) => place.origin === origin;
const A = "https://a.example";

describe("a script of an agent's", () => {
  it("runs in the document that was looked at or in none, whenever the page goes elsewhere", async () => {
    const alone = browser(doc(`${A}/`));
    const docs = documentsOf(alone, only(A));
    expect((await docs.run(await docs.enter(), "note('ran'); secret")).result.value).toBe(`secret of ${A}`);
    const steps = alone.steps();
    let ran = 0;
    for (let at = 0; at <= steps; at++) {
      const [mine, bank] = [doc(`${A}/`), doc("https://bank.example/")];
      const docs = documentsOf(browser(mine, (step) => (step === at ? bank : undefined)), only(A));
      const answer = await docs.enter().then((held) => docs.run(held, "note('ran'); secret")).then(({ result }) => result.value, (error: Error) => error.message);
      expect(bank.ran, `step ${at}`).toEqual([]);
      expect(answer).not.toMatch(/secret of https:\/\/bank/);
      if (mine.ran.length > 0) ran++;
      // It ran where it might, and its answer came too late to be sure whose it is.
      if (mine.ran.length > 0 && at < steps) expect(answer).toBe(MOVED);
    }
    expect(ran).toBeGreaterThan(0);
  });

  it("cannot get out of the block that looks where it is", async () => {
    const mine = doc(`${A}/`);
    const docs = documentsOf(browser(mine), only(A));
    for (const source of ["1 } note('out'); {", "} else { note('out') } if (true) {", "1; /*", "`${"]) await expect(docs.enter().then((held) => docs.run(held, source))).rejects.toThrow(SyntaxError);
    expect(mine.ran).toEqual([]);
    // Whatever is a script by itself is one there.
    for (const [source, value] of [["const a = 1; a + 1 // two", 2], ["function f() { return 3 } f()", 3], ["({ a: 1 }).a", 1], ["var x = 5", undefined], ["if (false) 1; else 4", 4]] as const) expect((await docs.run(await docs.enter(), source)).result.value).toBe(value);
  });

  it("goes by the origin a blank document has, which the page cannot say for itself", async () => {
    const blank = doc("about:blank", A);
    vm.runInContext("globalThis.origin = 'https://other.example'", blank.global);
    await expect(documentsOf(browser(blank), only("https://other.example")).enter()).rejects.toThrow(/a\.example/);
    expect((await documentsOf(browser(blank), only(A)).enter()).place.origin).toBe(A);
    const nobodys = doc("about:blank", "null");
    await expect(documentsOf(browser(nobodys), ({ origin, url }) => /^https/.test(origin) || /^https/.test(url)).enter()).rejects.toThrow(/blank/);
  });

  it("is let in anew at each step, and not by what was so before", async () => {
    let may = true;
    const docs = documentsOf(browser(doc(`${A}/`)), () => may);
    await docs.enter();
    may = false;
    await expect(docs.enter()).rejects.toThrow(/has not let you use/);
  });
});

it("names an element of one document in no other", async () => {
  const [mine, bank] = [doc(`${A}/`), doc("https://bank.example/")];
  let there = mine;
  const docs = documentsOf(browser(mine, () => there), () => true);
  const held = await docs.enter();
  const node = await docs.node(held, 7);
  there = bank;
  await expect(docs.callOn(node, "function () { note('pressed') }")).rejects.toThrow(MOVED);
  await expect(docs.node(held, 7)).rejects.toThrow(MOVED);
  await expect(docs.read(held, async () => "tree")).rejects.toThrow(MOVED);
  expect(bank.ran).toEqual([]);
});
