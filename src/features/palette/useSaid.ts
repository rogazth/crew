import { useEffect, useState } from "react";
import { searchSaid, type SentFile } from "../../state/paletteSaid";
import { saidIn, type Said } from "./offered";

/** Shorter than this, it is in every chat. */
const SHORTEST = 2;

type Answer = { query: string; rows: Said[]; sent: SentFile[]; done: boolean };
const NONE: Answer = { query: "", rows: [], sent: [], done: true };

/** The chats where the query was said, and the library's files with that name. While another is looked for, the ones there were stay. `settled`: that is all there is. */
export function useSaid(query: string): { said: Said[]; sent: SentFile[]; settled: boolean } {
  const [answer, setAnswer] = useState(NONE);
  const asked = query.length >= SHORTEST;
  if (!asked && answer !== NONE) setAnswer(NONE);
  useEffect(() => (asked ? searchSaid(query, (hits, sent, done) => setAnswer({ query, rows: saidIn(hits), sent, done })) : undefined), [asked, query]);
  return { said: answer.rows, sent: answer.sent, settled: !asked || (answer.query === query && answer.done) };
}
