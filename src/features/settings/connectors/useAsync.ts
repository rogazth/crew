import { useState } from "react";

/** What it does, and whether it is being done. */
export function useAsync<Args extends unknown[]>(act: (...args: Args) => Promise<unknown>): [boolean, (...args: Args) => Promise<void>] {
  const [busy, setBusy] = useState(false);
  return [
    busy,
    async (...args) => {
      setBusy(true);
      await act(...args);
      setBusy(false);
    },
  ];
}
