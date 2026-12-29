import { useSessions } from "./sessions";

/** What a conversation is called, by its id or by the first eight characters of it, which is how a call names it. Nothing when it is not known here. */
export function sessionNamed(id: string): string | undefined {
  const { rows } = useSessions.getState();
  const row = rows[id] ?? (id.length < 36 ? Object.values(rows).find((one) => one.id.startsWith(id)) : undefined);
  return row?.name.trim() || undefined;
}
