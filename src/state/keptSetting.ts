import { create } from "zustand";
import { client } from "../lib/client";
import { EnvDown, LOCAL, onConnected } from "../lib/client/registry";
import type { SettingRow, SettingsChanged } from "../lib/protocol";
import type { SettingDef } from "../lib/settingsEngine/define";

/** A setting the window's own crewd keeps, as this window knows it. It is read the first time it is asked for. */
export type KeptSetting<T> = {
  useValue: () => T;
  now: () => T;
  /** Once it was read. While it can't be, it is tried again each time the connection is back. */
  ready: () => Promise<void>;
  /** Whether it was. Until then its value is the one of who never chose, with what was changed here. */
  isRead: () => boolean;
  /** Shown at once, and kept once what is kept already is known. Back to what it was if crewd refuses it. */
  change: (to: Edit<T>) => Promise<void>;
  /** Hears each value, the first one read too. */
  watch: (hear: (value: T) => void) => () => void;
};

type Edit<T> = (value: T) => T;

export function keptSetting<T>(def: SettingDef<T>): KeptSetting<T> {
  const store = create<{ value: T }>()(() => ({ value: def.fallback }));
  /** What crewd has. */
  let kept = { raw: null as string | null, value: def.fallback, revision: -1 };
  let read = false;
  /** What was changed here and crewd does not have yet, in order. */
  let edits: Edit<T>[] = [];
  let started = false;
  let working: Promise<void> | null = null;
  let everRead = false;
  let heard: () => void = () => {};
  const ready = new Promise<void>((resolve) => (heard = resolve));

  const show = () => {
    const value = edits.reduce((so, edit) => edit(so), kept.value);
    if (value !== store.getState().value) store.setState({ value });
  };
  const take = (row: SettingRow | undefined) => {
    if (row?.key !== def.key || row.revision < kept.revision) return;
    const value = row.value === kept.raw ? kept.value : def.parse(row.value);
    kept = { ...kept, raw: row.value, value, revision: row.revision };
    show();
  };

  async function ask() {
    const rows = await client.request<SettingRow[]>("settings_list", {}, LOCAL);
    read = everRead = true;
    take(rows.find(({ key }) => key === def.key));
    heard();
  }

  /** Writes what was changed over all there is, never over what is not known. */
  async function write() {
    const count = edits.length;
    const value = edits.reduce((so, edit) => edit(so), kept.value);
    let row: SettingRow | undefined;
    try {
      if (value !== kept.value) row = await client.request<SettingRow>("settings_set", { key: def.key, value: def.format(value), scope: def.scope }, LOCAL);
    } catch (failure) {
      // Refused, there is nothing to wait for.
      if (failure instanceof EnvDown) throw failure;
    }
    edits = edits.slice(count);
    take(row);
    show();
  }

  async function work() {
    try {
      if (!read) await ask();
      while (edits.length > 0) await write();
    } catch {
      // Out of reach: it goes on when the connection is back, from what is kept by then.
      read = false;
    }
  }
  const go = () => (working ??= work().finally(() => (working = null)));

  function start() {
    if (started) return;
    started = true;
    client.on("settings-changed", (payload, env) => {
      if (env === LOCAL) (payload as SettingsChanged).rows.forEach(take);
    });
    onConnected((env) => {
      if (env === LOCAL && !read) void go();
    });
    void go();
  }

  return {
    useValue: () => store((state) => state.value),
    now: () => store.getState().value,
    ready: () => {
      start();
      return ready;
    },
    change: async (to) => {
      start();
      edits = [...edits, to];
      show();
      await go();
      // It came while the last one was being written.
      if (read && edits.includes(to)) await go();
    },
    isRead: () => everRead,
    watch: (hear) => store.subscribe(({ value }) => hear(value)),
  };
}
