import { createJSONStorage, persist as persisted } from "zustand/middleware";

/** What is kept stays as it was when there is no room for more, and whoever changed something goes on: the store has it, though a window that opens again will not. */
function put(name: string, value: string) {
  try {
    window.localStorage.setItem(name, value);
  } catch (failure) {
    console.warn(`${name}: not kept`, failure);
  }
}

const room = createJSONStorage<never>(() => {
  const { localStorage } = window;
  return { getItem: (name) => localStorage.getItem(name), setItem: put, removeItem: (name) => localStorage.removeItem(name) };
});

/** Zustand's, for every store that this window keeps: a full disk is not an error of what the person was doing. */
export const persist = ((state: never, options: object) => persisted(state, { ...(room && { storage: room }), ...options } as never)) as unknown as typeof persisted;
