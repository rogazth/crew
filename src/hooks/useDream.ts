import { useCallback, useEffect, useState } from "react";
import * as api from "../lib/api";
import { client } from "../lib/client";
import { tidyError } from "../lib/dreaming";
import { changesMemoryOf } from "../lib/memory";
import type { DreamPass, DreamUndone } from "../lib/protocol";

/**
 * A bot's overnight tidy-up as its memory card shows it: the last run that changed something,
 * read when the card opens and again whenever the daemon says the bot's row changed (a run
 * finished, an undo, another window), with "Undo" and "Tidy now".
 */
export function useDream(botId: string) {
  const [pass, setPass] = useState<DreamPass | null | undefined>(undefined);
  // What undoing the run in `pass` did, for the line that says an entry was left as the user changed it.
  const [undone, setUndone] = useState<{ passId: number; result: DreamUndone } | null>(null);
  const [busy, setBusy] = useState<"undo" | "run" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .botDreamLast(botId)
        .then((last) => !cancelled && setPass(last))
        .catch(() => !cancelled && setPass(null));
    void load();
    const off = client.on("session-updated", (payload) => changesMemoryOf(botId, payload) && void load());
    const offReconnect = client.onReconnect(() => void load());
    return () => {
      cancelled = true;
      off();
      offReconnect();
    };
  }, [botId]);

  const undo = useCallback(async () => {
    if (!pass || busy) return;
    setBusy("undo");
    setMessage(null);
    try {
      const result = await api.botDreamUndo(botId, pass.id);
      setUndone({ passId: pass.id, result });
      setPass({ ...pass, status: "undone" });
    } catch (failure) {
      setMessage(tidyError(failure));
    } finally {
      setBusy(null);
    }
  }, [botId, pass, busy]);

  /** Tidies now; says what came of it when it changed nothing, which leaves no run to show. */
  const run = useCallback(async () => {
    if (busy) return;
    setBusy("run");
    setMessage(null);
    try {
      const made = await api.botDreamRun(botId);
      if (made.changes.length === 0) setMessage(pass ? "Already tidy." : "Nothing to change.");
      else setPass(made);
    } catch (failure) {
      setMessage(tidyError(failure));
    } finally {
      setBusy(null);
    }
  }, [botId, busy, pass]);

  return { pass: pass ?? null, loaded: pass !== undefined, undone: pass && undone?.passId === pass.id ? undone.result : null, busy, message, undo, run };
}
