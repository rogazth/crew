import { beforeEach, expect, it, vi } from "vitest";
import type { SettingRow } from "../lib/protocol";
import { defineSetting } from "../lib/settingsEngine/define";

const crewd = vi.hoisted(() => ({
  down: false,
  refuses: false,
  value: null as string | null,
  revision: 1,
  written: [] as string[],
  hello: new Set<(env: string) => void>(),
  hear: (_: { rows: unknown[] }, __: string) => {},
}));
class Down extends Error {}

vi.mock("../lib/client/registry", () => ({ LOCAL: "local", EnvDown: Down, onConnected: (hook: (env: string) => void) => crewd.hello.add(hook) }));
vi.mock("../lib/client", () => ({
  client: {
    on: (_: string, hear: typeof crewd.hear) => (crewd.hear = hear),
    request: async (method: string, { value }: { value: string }) => {
      if (crewd.down) throw new Down();
      if (method === "settings_list") return [row()];
      if (crewd.refuses) throw new Error("no");
      crewd.value = value;
      crewd.revision++;
      crewd.written.push(value);
      return row();
    },
  },
}));

const row = (): SettingRow => ({ key: "list", value: crewd.value, scope: "device", revision: crewd.revision, origin: "" });
const def = defineSetting<string[]>({ key: "list", scope: "device", fallback: [], parse: (raw) => (raw ? raw.split(",") : []), format: (list) => list.join() });
const add = (what: string) => (list: string[]) => [...list, what];
const settled = () => new Promise((resolve) => setTimeout(resolve));
const back = () => {
  crewd.down = false;
  for (const hook of crewd.hello) hook("local");
  return settled();
};

const { keptSetting } = await import("./keptSetting");

beforeEach(() => {
  Object.assign(crewd, { down: false, refuses: false, value: "a,b", revision: 1, written: [] });
  crewd.hello.clear();
});

it("never writes over what it could not read", async () => {
  crewd.down = true;
  const setting = keptSetting(def);
  await setting.change(add("c"));
  expect(setting.now()).toEqual(["c"]);
  expect(setting.isRead()).toBe(false);
  await back();
  expect(crewd.written).toEqual(["a,b,c"]);
  expect(setting.now()).toEqual(["a", "b", "c"]);
});

it("is read once the connection is back, with nobody asking again", async () => {
  crewd.down = true;
  const setting = keptSetting(def);
  const ready = setting.ready();
  await settled();
  await back();
  await ready;
  expect(setting.now()).toEqual(["a", "b"]);
});

it("keeps a change that a drop caught, over what others wrote meanwhile", async () => {
  const setting = keptSetting(def);
  await setting.ready();
  crewd.down = true;
  await setting.change(add("c"));
  expect(setting.now()).toEqual(["a", "b", "c"]);
  Object.assign(crewd, { value: "a", revision: 5 });
  await back();
  expect(setting.now()).toEqual(["a", "c"]);
  expect(crewd.value).toBe("a,c");
});

it("writes two changes in their order, and goes back from one that is refused", async () => {
  const setting = keptSetting(def);
  await Promise.all([setting.change(add("c")), setting.change(add("d"))]);
  expect(crewd.value).toBe("a,b,c,d");
  crewd.refuses = true;
  await setting.change(add("e"));
  expect(setting.now()).toEqual(["a", "b", "c", "d"]);
});

it("hears what another window chose", async () => {
  const setting = keptSetting(def);
  await setting.ready();
  crewd.hear({ rows: [{ ...row(), value: "z", revision: 9 }] }, "local");
  crewd.hear({ rows: [{ ...row(), value: "old", revision: 3 }] }, "local");
  expect(setting.now()).toEqual(["z"]);
});
