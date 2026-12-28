import { useEffect } from "react";
import { create } from "zustand";
import { client } from "../lib/client";
import { saidLast } from "../lib/lastSaid";
import type { MessagePage } from "../lib/protocol";
import type { Session } from "../lib/types";
import { lineOf } from "./arrange";
import { useSessions } from "./sessions";

/** What an older crewd does not say with the chat: it is read from its end. `of`: what the chat was at when it was. */
type Read = { of: string; line: string };
const useRead = create<Record<string, Read>>()(() => ({}));
const reading = new Map<string, string>();

const PAGE = 60;
/** A long turn is nearly all tools: this many pages back it is given up. */
const PAGES = 5;

/** What the person wrote is stored just after the chat says that it works. */
const WRITTEN_MS = 300;

const works = ({ status }: Session) => status === "working" || status === "starting";
/** At work it changes all the time: it is read as that begins, for what the person wrote, and once it ends. */
const stateOf = (row: Session) => (works(row) ? "works" : `${row.status} ${row.updatedAt}`);

async function read(row: Session) {
  const of = stateOf(row);
  if (reading.get(row.id) === of || useRead.getState()[row.id]?.of === of) return;
  reading.set(row.id, of);
  try {
    if (works(row)) await new Promise((later) => setTimeout(later, WRITTEN_MS));
    let line: string | null = null;
    let beforePos: number | undefined;
    for (let page = 0; page < PAGES && line === null; page++) {
      const { blocks, fromPos, more } = await client.request<MessagePage>("transcript_tail", { sessionId: row.id, limit: PAGE, steps: false, ...(beforePos !== undefined && { beforePos }) });
      line = saidLast(blocks, works(row) && page === 0);
      if (!more) break;
      beforePos = fromPos;
    }
    if (reading.get(row.id) === of) useRead.setState(({ [row.id]: held }) => ({ [row.id]: { of, line: line ?? held?.line ?? "" } }));
  } catch {
    // Its machine is off: it is read when there is something new of it.
  } finally {
    if (reading.get(row.id) === of) reading.delete(row.id);
  }
}

/** The line under a bot's name. */
export function useLastLine(id: string): string {
  const said = useSessions(({ rows }) => (rows[id] ? lineOf(rows[id]) : ""));
  const now = useSessions(({ rows }) => (rows[id] && !rows[id].lastMessage ? stateOf(rows[id]) : null));
  const older = useRead((state) => state[id]?.line ?? "");
  useEffect(() => {
    const row = useSessions.getState().rows[id];
    if (now !== null && row) void read(row);
  }, [id, now]);
  return said || (now === null ? "" : older);
}
