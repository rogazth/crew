import { useEffect, useState } from "react";
import * as api from "../lib/api";
import { client } from "../lib/client";
import { reloader } from "../lib/reloader";
import { fromRow, type Routine } from "../lib/routines";
import { onRoutinesChanged } from "../lib/scheduler";
import type { Session } from "../lib/types";

/** A routine with the bot that owns it and the directory it runs in. */
export type RoutineEntry = { routine: Routine; session: Session; cwd: string };

/**
 * Every routine in the app, not just the active workspace's: the scheduler fires
 * them all, so the screen that manages them has to show them all. `null` while loading.
 */
export function useRoutines(): RoutineEntry[] | null {
  const [entries, setEntries] = useState<RoutineEntry[] | null>(null);

  useEffect(() => {
    // Only the latest answer lands, and one that fails keeps the list on screen
    // and is tried again.
    const list = reloader(api.listRoutines, {
      loaded: (rows) => setEntries(rows.map((row) => ({ ...row, routine: fromRow(row.routine) }))),
      failed: (everLoaded) => {
        if (!everLoaded) setEntries([]);
      },
    });
    list.load();
    // Saves and deletes go through the scheduler module. A run is the daemon's
    // doing, and it says so on the wire the moment the history moves: start,
    // skip and end alike.
    const unsubscribe = onRoutinesChanged(list.load);
    const offFired = client.on("routines-changed", list.load);
    // What the daemon said while the socket was down is lost; the list is not.
    const offReconnect = client.onReconnect(list.load);
    return () => {
      list.stop();
      unsubscribe();
      offFired();
      offReconnect();
    };
  }, []);

  return entries;
}
