import type { ProjectFile, SearchHit, SearchQuery } from "../lib/protocol";
import { envsOf } from "../lib/client/registry";
import { libraryNamed } from "./libraryNames";
import { findMessages } from "./messageFinds";
import { answering } from "./paletteReach";
import { useWorkspaces } from "./workspaces";

/** A pause in typing, not a letter: the search waits for it. */
const PAUSE_MS = 160;
/** Enough lines to find the best one of many chats: a tool's output matches too, and is passed over. */
const LINES = 300;
const SAID = new Set<string>(["user", "assistant"]);
/** Files of the library, and how long the first answer waits for them: what is found has its place from the start. */
const SENT = 3;
const PATIENCE_MS = 250;

/** A file of the library, and its machine. */
export type SentFile = ProjectFile & { envId: string };

async function filesSent(query: string, machines: readonly string[]): Promise<SentFile[]> {
  const { activeId } = useWorkspaces.getState();
  const on = activeId ? envsOf(activeId).filter((envId) => machines.includes(envId)) : [];
  const found = Promise.all(on.map(async (envId) => (await libraryNamed(activeId!, envId, query, SENT)).map((file) => ({ ...file, envId }))));
  const late = new Promise<SentFile[][]>((done) => setTimeout(() => done([]), PATIENCE_MS));
  return (await Promise.race([found, late])).flat().slice(0, SENT);
}

/**
 * Looks for a text in what was said in the chats of every machine, and in the names of the library's files. `land` hears all there is so far, the best
 * first and one line a chat, each time a machine answers: what it had stays where it was. The answer calls it off.
 */
export function searchSaid(query: string, land: (hits: SearchHit[], files: SentFile[], done: boolean) => void): () => void {
  let live = true;
  const timer = setTimeout(() => {
    const machines = answering();
    const files = filesSent(query, machines);
    const best = new Map<string, SearchHit>();
    let left = machines.length;
    for (const envId of machines) {
      const asked: SearchQuery = { query, sessionIds: [], limit: LINES, sort: "relevance" };
      void findMessages("palette", envId, asked)
        // An older Crew, or one that went off: what the others found is what there is.
        .catch((): SearchHit[] => [])
        .then(async (hits) => {
          const sent = await files;
          if (!live || !hits) return;
          for (const hit of hits) if (SAID.has(hit.role) && !best.has(hit.sessionId)) best.set(hit.sessionId, hit);
          land([...best.values()], sent, --left === 0);
        });
    }
  }, PAUSE_MS);
  return () => {
    live = false;
    clearTimeout(timer);
  };
}
