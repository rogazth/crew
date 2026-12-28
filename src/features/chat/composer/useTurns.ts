import { useRef, useState } from "react";
import type { Account } from "../../../lib/connectors";
import { turnAccount } from "../../../state/composerConnectors";

/** What could not be saved of an account. */
export type Failure = { on: boolean; why: string };

/** The accounts of a workspace as the person has them: what was asked for shows at once, and goes back if it can't be saved. */
export function useTurns(envId: string, workspaceId: string) {
  const [wanted, setWanted] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, Failure>>({});
  // An account's own go one after the other: the last is what stays.
  const saving = useRef(new Map<string, Promise<void>>());
  const turn = async ({ id }: Pick<Account, "id">, on: boolean) => {
    setWanted((now) => ({ ...now, [id]: on }));
    setFailed((now) => without(now, id));
    const save = (saving.current.get(id) ?? Promise.resolve()).catch(() => {}).then(() => turnAccount(envId, workspaceId, id, on));
    saving.current.set(id, save);
    const failure = await save.then(
      () => null,
      (reason: unknown) => ({ on, why: reason instanceof Error ? reason.message : String(reason) }),
    );
    if (saving.current.get(id) !== save) return;
    saving.current.delete(id);
    if (failure) setFailed((now) => ({ ...now, [id]: failure }));
    setWanted((now) => without(now, id));
  };
  return { wanted, turn, failed, forget: () => setFailed({}) };
}

export type Turns = ReturnType<typeof useTurns>;

const without = <T,>(all: Record<string, T>, id: string) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));
