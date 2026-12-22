// Sending from a start screen: what makes the message wait (files on their way,
// a machine being set up), taking the files to the machine it starts on, and
// keeping the message when it could not leave.
import { useEffect, useRef, useState } from "react";
import type { AttachedFile } from "../lib/blocks";
import { LOCAL } from "../lib/client/route";
import { FIRST, sessionDraftKey } from "../lib/drafts";
import type { Session } from "../lib/types";
import { heldSend, type Held } from "../lib/startMachine";
import { extensionFor, pathSource, upload } from "../lib/upload";
import { drafts } from "./useDraft";
import { useUploads } from "./useUploads";
import type { StartMachines, useMachineSetup } from "./useStartMachine";

/** What sending answers with: the session it made, or nothing when none was made. */
export type Asked = Promise<Pick<Session, "id"> | null | undefined>;

/** Why the last message did not leave; it is back in the composer. */
export type SendProblem = { envId: string; text: string; detail?: string };

type Options = {
  draftKey: string;
  envId: string;
  machines: StartMachines;
  setup: ReturnType<typeof useMachineSetup>;
  /** A file that was on its way arrived, as a path on this Mac. */
  onUploaded: (paths: string[]) => void;
  /** The message as the composer has it now. */
  message: () => { text: string; files: AttachedFile[]; linked: string };
  post: (linked: string, files: AttachedFile[], envId: string) => Asked;
  onSent: () => void;
};

export function useStartSend(options: Options) {
  const { envId, machines, setup } = options;
  const current = machines.current;
  const state = current?.state;
  const [armed, setArmed] = useState<Held | null>(null);
  const [problem, setProblem] = useState<SendProblem | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  // Files pasted or dropped on their way to disk: a send waits for them, and one that fails stops it.
  const uploads = useUploads({ onDone: options.onUploaded, onFail: () => setArmed(null) });
  const uploading = uploads.busy;
  const preparing = state === "cloning" || setup.busy === envId;
  const unready = state === "setup" || state === "connecting" || preparing;
  const failed = setup.failed?.envId === envId;

  const deliver = () => {
    const { text, files, linked } = options.message();
    if (!text && files.length === 0) return;
    const to = envId;
    const name = current?.name ?? "This Mac";
    setProblem(null);
    // The composer empties now; the words stay stored until a session has them.
    const message = drafts.send(options.draftKey);
    const back = () => drafts.giveBack(options.draftKey, message);
    const stayed = (error: unknown, what: string) => {
      back();
      setProblem({ envId: to, text: `${what} Your message is still here.`, detail: error instanceof Error ? error.message : String(error) });
    };
    // The session made, the words are its own until its first turn is taken; none made, they are back here,
    // with the pick they were to be sent with.
    const post = (sent: AttachedFile[]) => {
      const made = (session: Awaited<Asked>) => {
        if (!session) return back();
        drafts.handOver(options.draftKey, message, sessionDraftKey(session.id), FIRST, sent);
        options.onSent();
      };
      // Why it failed still reaches the trace, as a promise nobody caught: the error alone, never the words.
      const failed = (error: unknown) => {
        stayed(error, `The session didn't start on ${name}.`);
        throw error;
      };
      try {
        void options.post(linked, sent, to).then(made, failed);
      } catch (error) {
        failed(error);
      }
    };
    if (to === LOCAL || files.length === 0) return post(files);
    setSending(name);
    void Promise.all(
      files.map(async (file) => {
        const source = await pathSource(file.path);
        return { ...file, path: await upload(source, to, extensionFor(source.name)) };
      }),
    ).then(
      (sent) => {
        setSending(null);
        post(sent);
      },
      (error: unknown) => {
        setSending(null);
        stayed(error, `The files didn't reach ${name}.`);
      },
    );
  };

  const stuck = () => setProblem({ envId, text: `${current?.name ?? "This Mac"} couldn't be set up. Your message is still here.` });
  const latest = useRef({ deliver, stuck, run: setup.run });
  useEffect(() => {
    latest.current = { deliver, stuck, run: setup.run };
  });

  const busy = setup.busy === envId;
  useEffect(() => {
    if (!armed) return;
    const step = heldSend(armed, { envId, state, busy, failed, uploading });
    if (step === "wait") return;
    if (step === "prepare") {
      latest.current.run(envId);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- once for each send
      setArmed({ ...armed, asked: true });
      return;
    }
    setArmed(null);
    if (step === "stuck") latest.current.stuck();
    if (step === "send") latest.current.deliver();
  }, [armed, busy, envId, failed, state, uploading]);

  const send = () => {
    // Enter again changes nothing: only the button cancels.
    if (armed) return;
    const { text, files } = options.message();
    if (!text && files.length === 0 && !uploading) return;
    setProblem(null);
    if (uploading || unready) {
      // Asked again after a failure: it is tried again.
      if (failed) setup.run(envId);
      setArmed({ envId, lacking: state === "missing", asked: failed });
    } else deliver();
  };

  return {
    send,
    armed: armed !== null,
    cancel: () => setArmed(null),
    /** The machine the files are on their way to. */
    sending,
    uploads: uploads.uploads,
    uploading,
    startUploads: uploads.start,
    /** Taking a file out changes what was sent: the send waits for the person again. */
    dismissUpload: (id: number) => {
      setArmed(null);
      uploads.dismiss(id);
    },
    problem,
  };
}
