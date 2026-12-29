// The ground the time is read from while a phone's window is back (behind.ts). iOS paints that time outside the page, which is not drawn
// here: only that the black comes as the window starts back and leaves as it starts forward.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { goBack, takeBack } from "./behind";

type El = {
  tag: string;
  id: string;
  className: string;
  name: string;
  isConnected: boolean;
  parent: El | null;
  kids: El[];
  attrs: Map<string, string>;
  style: {
    backgroundColor: string;
    transform: string;
    transition: string;
    removeProperty(name: string): void;
  };
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  append(...nodes: El[]): void;
  prepend(...nodes: El[]): void;
  remove(): void;
};

const htmlWrote: string[] = [];
let reduce = false;
let html: El;
let body: El;
let head: El;
let root: El;

class Matrix {
  a: number;
  constructor(init?: string) {
    this.a = Number(/matrix\(([-0-9.]+)/.exec(init ?? "")?.[1] ?? 1);
  }
}

function element(tag: string, log = false): El {
  const values: Record<string, string> = {};
  const el: El = {
    tag,
    id: "",
    className: "",
    name: "",
    isConnected: false,
    parent: null,
    kids: [],
    attrs: new Map(),
    style: {
      get backgroundColor() {
        return values.backgroundColor ?? "";
      },
      set backgroundColor(value: string) {
        if ((values.backgroundColor ?? "") === value) return;
        values.backgroundColor = value;
        if (log) htmlWrote.push(value);
      },
      get transform() {
        return values.transform ?? "";
      },
      set transform(value: string) {
        values.transform = value;
      },
      get transition() {
        return values.transition ?? "";
      },
      set transition(value: string) {
        values.transition = value;
      },
      removeProperty(name: string) {
        delete values[name];
      },
    },
    setAttribute(name: string, value: string) {
      el.attrs.set(name, value);
      if (name === "name") el.name = value;
    },
    getAttribute: (name) => el.attrs.get(name) ?? null,
    removeAttribute(name: string) {
      el.attrs.delete(name);
    },
    hasAttribute: (name) => el.attrs.has(name),
    append(...nodes) {
      for (const node of nodes) attach(el, node, el.kids.length);
    },
    prepend(...nodes) {
      for (const node of nodes) attach(el, node, 0);
    },
    remove() {
      el.parent?.kids.splice(el.parent.kids.indexOf(el), 1);
      el.parent = null;
      el.isConnected = false;
    },
  };
  return el;
}

function attach(parent: El, node: El, at: number) {
  if (node.parent) node.parent.kids.splice(node.parent.kids.indexOf(node), 1);
  node.parent = parent;
  node.isConnected = parent.isConnected;
  parent.kids.splice(at, 0, node);
}

function walk(el: El, take: (el: El) => boolean): El | null {
  if (take(el)) return el;
  for (const kid of el.kids) {
    const found = walk(kid, take);
    if (found) return found;
  }
  return null;
}

const queued = new Map<number, FrameRequestCallback>();
let frame = 1;
function flushFrames() {
  const batch = [...queued.values()];
  queued.clear();
  for (const one of batch) one(0);
}

function install() {
  html = element("html", true);
  head = element("head");
  body = element("body");
  root = element("div");
  root.id = "root";
  html.isConnected = true;
  html.append(head, body);
  body.append(root);
  const query = (selector: string) => {
    if (selector === 'meta[name="theme-color"]') return walk(html, (el) => el.tag === "meta" && (el.name === "theme-color" || el.attrs.get("name") === "theme-color"));
    if (selector === ".drawer-ground") return walk(html, (el) => el.className === "drawer-ground");
    return null;
  };
  vi.stubGlobal("document", {
    documentElement: html,
    head,
    body,
    createElement: (tag: string) => element(tag),
    getElementById: (id: string) => walk(html, (el) => el.id === id),
    querySelector: query,
  });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduce && query.includes("prefers-reduced-motion") }));
  vi.stubGlobal("getComputedStyle", (el: El) => {
    const scale = /scale\(([\d.]+)\)/.exec(el.style.transform);
    const a = scale ? Number(scale[1]) : 1;
    return { transform: `matrix(${a}, 0, 0, ${a}, 0, 0)`, columnGap: "0px" };
  });
  vi.stubGlobal("DOMMatrix", Matrix);
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = frame++;
    queued.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => void queued.delete(id));
}

const BLACK = { html: "#000000", body: "#000000", theme: "#000000" };
const CLEAR = { html: "", body: "", theme: null as string | null };

function colors() {
  const meta = document.querySelector('meta[name="theme-color"]');
  return { html: document.documentElement.style.backgroundColor, body: document.body.style.backgroundColor, theme: meta?.getAttribute("content") ?? null };
}

function metas(): Element[] {
  const found: El[] = [];
  walk(html, (el) => {
    if (el.tag === "meta" && el.name === "theme-color") found.push(el);
    return false;
  });
  return found as unknown as Element[];
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  install();
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  reduce = false;
  goBack(false);
  vi.runAllTimers();
  flushFrames();
  for (const meta of [...metas()]) meta.remove();
  document.documentElement.style.backgroundColor = "";
  document.body.style.backgroundColor = "";
  htmlWrote.length = 0;
});

test("the time goes black as the window starts back, and is itself again as it starts forward", () => {
  goBack(true);
  expect(colors()).toEqual(BLACK);
  expect(root.hasAttribute("data-behind")).toBe(true);
  expect(document.querySelector(".drawer-ground")).not.toBeNull();
  goBack(false);
  // With the move, while the window is still on its way home.
  expect(colors()).toEqual(CLEAR);
  expect(root.hasAttribute("data-behind")).toBe(true);
  vi.runAllTimers();
  expect(root.hasAttribute("data-behind")).toBe(false);
  expect(document.querySelector(".drawer-ground")).toBeNull();
  expect(colors()).toEqual(CLEAR);
  expect(metas()).toEqual([]);
});

test("opened and closed before it has settled, nothing of the black is left", () => {
  goBack(true);
  goBack(false);
  expect(colors()).toEqual(CLEAR);
  vi.runAllTimers();
  flushFrames();
  expect(colors()).toEqual(CLEAR);
  expect(root.hasAttribute("data-behind")).toBe(false);
  expect(htmlWrote).toEqual(["#000000", ""]);
});

test("a drawer that takes the place of another leaves the time black", () => {
  goBack(true);
  goBack(true);
  expect(colors()).toEqual(BLACK);
  expect(htmlWrote).toEqual(["#000000"]);
  // Closed and opened again before the first has finished leaving.
  goBack(false);
  goBack(true);
  vi.runAllTimers();
  flushFrames();
  expect(colors()).toEqual(BLACK);
  expect(root.hasAttribute("data-behind")).toBe(true);
  expect(htmlWrote).toEqual(["#000000", "", "#000000"]);
});

test("a finger leaves the time until the card is let go, and then follows that way", () => {
  goBack(true);
  flushFrames();
  flushFrames();
  const move = takeBack(0, 400);
  move(80);
  move(220);
  move(400);
  move(30);
  expect(colors()).toEqual(BLACK);
  expect(htmlWrote).toEqual(["#000000"]);
  goBack(false);
  expect(colors()).toEqual(CLEAR);
});

test("let go back into place, the time stays black and does not blink", () => {
  goBack(true);
  const move = takeBack(40, 400);
  move(300);
  move(10);
  goBack(true);
  expect(colors()).toEqual(BLACK);
  expect(htmlWrote).toEqual(["#000000"]);
  expect(root.hasAttribute("data-behind")).toBe(true);
});

test("with motion reduced the window stays forward and the time stays with the page", () => {
  reduce = true;
  goBack(true);
  expect(root.hasAttribute("data-behind")).toBe(false);
  expect(colors()).toEqual(CLEAR);
  expect(htmlWrote).toEqual([]);
  goBack(false);
  expect(colors()).toEqual(CLEAR);
});

test("what was already there is put back, and a theme that changes underneath is not frozen", () => {
  const meta = document.createElement("meta");
  meta.setAttribute("name", "theme-color");
  meta.setAttribute("content", "#f8f8f8");
  document.head.append(meta);
  document.documentElement.style.backgroundColor = "";
  document.body.style.backgroundColor = "";
  htmlWrote.length = 0;
  goBack(true);
  expect(meta.getAttribute("content")).toBe("#000000");
  expect(metas()).toHaveLength(1);
  // Light to dark while it is open: the black stays. Closing does not paint the light ground back on.
  expect(colors()).toEqual(BLACK);
  goBack(false);
  expect(document.documentElement.style.backgroundColor).toBe("");
  expect(document.body.style.backgroundColor).toBe("");
  expect(meta.getAttribute("content")).toBe("#f8f8f8");
  expect(meta.isConnected).toBe(true);
  expect(htmlWrote).toEqual(["#000000", ""]);
});

test("an inline ground is put back as it was", () => {
  document.documentElement.style.backgroundColor = "rgb(14, 14, 16)";
  document.body.style.backgroundColor = "rgb(14, 14, 16)";
  goBack(true);
  expect(colors().html).toBe("#000000");
  expect(colors().body).toBe("#000000");
  goBack(false);
  expect(document.documentElement.style.backgroundColor).toBe("rgb(14, 14, 16)");
  expect(document.body.style.backgroundColor).toBe("rgb(14, 14, 16)");
  expect(colors().theme).toBeNull();
});
