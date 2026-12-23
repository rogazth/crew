import { useCallback, useRef, useState } from "react";
import type { BotDraft } from "../chrome/BotDialog";
import { MIN_SAVE_MS } from "../lib/timing";
import type { Session } from "../lib/types";
import { setBotFace } from "./useBotFaces";
import type { useSessions } from "./useSessions";
import { showFailure } from "../lib/failure";

type Sessions = ReturnType<typeof useSessions>;

type Deps = {
  create: Sessions["create"];
  update: Sessions["update"];
  openSession: (session: Session) => void;
};

type Open = { session: Session | null; worktree?: string } | null;
type Fields = Omit<BotDraft, "face">;

/** One dialog serves both create and edit: a new bot is saved whole, a bot that exists a field at a time. */
export function useBotSheet({ create, update, openSession }: Deps) {
  const [sheet, setSheet] = useState<Open>(null);
  // What is open now, for what lands after an await.
  const open = useRef<Open>(null);
  const show = useCallback((next: Open) => {
    open.current = next;
    setSheet(next);
  }, []);

  /** `worktree` is where a new bot is made, from "New bot here" on a worktree; the dialog itself has no picker. */
  const newBot = useCallback(
    (worktree?: string) => show(worktree ? { session: null, worktree } : { session: null }),
    [show],
  );
  const editBot = useCallback((session: Session) => show({ session }), [show]);
  const close = useCallback(() => show(null), [show]);

  /** Makes the drafted bot, then opens its chat and closes, unless the dialog was dismissed meanwhile. */
  const save = useCallback(
    async (draft: BotDraft) => {
      const dismissed = () => open.current !== sheet;
      // Writing is instant, which reads as cheap; the floor holds the spinner so the
      // sidebar row, the tab and the dialog's exit all land on the same beat.
      const settle = new Promise((r) => setTimeout(r, MIN_SAVE_MS));
      const { face, ...fields } = draft;
      let session: Session | null;
      try {
        // Made by hand, with its chat about to open: it speaks first, in the window's language if nothing says another.
        session = await create("bot", { ...fields, worktree: sheet?.worktree ?? null, greet: { locale: navigator.language } }, settle);
      } catch (failure) {
        // The dialog that would say it is gone.
        if (dismissed()) return showFailure("Could not create the bot", failure);
        throw failure;
      }
      if (!session) return close();
      setBotFace(session.id, face);
      if (dismissed()) return;
      openSession(session);
      close();
    },
    [close, create, openSession, sheet],
  );

  // Each bot's writes in a line: every one is sent whole, so it starts from what the one before it left.
  const writes = useRef(new Map<string, { tail: Promise<void>; saved: Fields }>());

  /** One change to a bot that exists, written at once; the rest of it as it stands. */
  const patch = useCallback(
    (session: Session, fields: Partial<BotDraft>) => {
      const { face, ...rest } = fields;
      if (face) setBotFace(session.id, face);
      if (Object.keys(rest).length === 0) return;
      let line = writes.current.get(session.id);
      if (!line) {
        const { name, provider, model, description, notifications, autonomy } = session;
        line = { tail: Promise.resolve(), saved: { name, provider, model, description, notifications, autonomy } };
        writes.current.set(session.id, line);
      }
      const mine = line;
      const tail: Promise<void> = mine.tail.then(async () => {
        const next = { ...mine.saved, ...rest };
        try {
          await update(session.id, next);
          mine.saved = next;
        } catch (failure) {
          showFailure("Could not save the bot", failure);
        }
        if (mine.tail === tail) writes.current.delete(session.id);
      });
      mine.tail = tail;
    },
    [update],
  );

  return { sheet, newBot, editBot, close, save, patch };
}
