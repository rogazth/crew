import { client } from "./client";
import { onConnected } from "./client/registry";
import type { LogChunk, PtyAttached, PtyResync } from "./protocol";
import type { Place } from "./services";

/** Where the output is written. `draw` hears each time what was written is on screen. */
export type Paper = {
  /** Starts over: what follows is all there is. */
  clear: () => void;
  write: (bytes: Uint8Array) => void;
  onDrawn: (drawn: () => void) => void;
};

/** Its machine sends this much more than it was told is drawn, and then stops: it is told each time half of a half has been. */
const TELL_EACH = 64 * 1024;

/** Writes what a run prints while it is up, from what its machine still holds of it. The answer ends it. */
export function followRun({ envId, ptyId, streamId }: { envId: string; ptyId: string; streamId: number }, paper: Paper): () => void {
  let ended = false;
  let attached = false;
  let turn = 0;
  let written = 0;
  let told = 0;

  const attach = async () => {
    attached = false;
    const mine = ++turn;
    const at = await client.request<PtyAttached>("pty_attach", { id: ptyId, from: 0 }, envId).catch(() => null);
    // One that is over, or on another stream, is said by its service. An older crewd does not name the stream.
    if (ended || mine !== turn || !at || at.ended || (at.stream ?? streamId) !== streamId) return;
    paper.clear();
    written = told = at.start;
    // What it holds comes right after this answer.
    attached = true;
  };

  const close = client.openStream(
    streamId,
    (bytes) => {
      if (!attached) return;
      written += bytes.length;
      paper.write(bytes);
    },
    ptyId,
    false,
  );
  paper.onDrawn(() => {
    if (written - told < TELL_EACH) return;
    told = written;
    void client.request("pty_ack", { id: ptyId, processed: written }, envId).catch(() => {});
  });
  const offs = [
    // It wrote more than there was time to draw, and some was let go. A hidden window has no frames: it reads on when it is seen.
    client.on("pty-resync", (payload, from) => {
      if (from === envId && (payload as PtyResync).id === ptyId) requestAnimationFrame(() => ended || void attach());
    }),
    onConnected((from) => from === envId && void attach()),
  ];
  void attach();
  return () => {
    ended = true;
    paper.onDrawn(() => {});
    close();
    for (const off of offs) off();
  };
}

type Left = { envId: string; workspaceId: string; id: string; place: Place; /** Where the last run starts in the log. */ from: number };

/** Writes what the last run in a place left, once it is over. The answer calls it off. */
export function readRun({ envId, workspaceId, id, place, from }: Left, paper: Paper): () => void {
  let ended = false;
  void client
    .request<LogChunk>("process_log_tail", { workspaceId, id, ...(place && { worktree: place }) }, envId)
    .then(({ text, start }) => {
      if (ended) return;
      const bytes = new TextEncoder().encode(text);
      paper.clear();
      paper.write(bytes.subarray(Math.max(0, from - start)));
    })
    .catch(() => {});
  return () => {
    ended = true;
  };
}
