import { useCallback, useEffect, useRef, useState } from "react";

/** A file on its way to another machine, shown as a chip until it has a path there. */
export type Upload = {
  id: number;
  name: string;
  size: number;
  sent: number;
  error?: string;
  /** An object URL for an image the clipboard or a drop handed over: what its tile shows before it has a path. */
  preview?: string;
};

export type UploadJob = {
  name: string;
  size: number;
  /** The bytes themselves, when they are an image here: the tile draws it while it travels. */
  file?: File;
  run: (onProgress: (sent: number) => void, signal: AbortSignal) => Promise<string>;
};

let next = 1;

const IMAGE = /^image\/(png|jpe?g|gif|webp)$/;

type Handlers = {
  /** A finished upload's path, and which upload it was. */
  onDone: (paths: string[], id: number) => void;
  /** An upload that stopped short; it stays in the list, with why, until dismissed. */
  onFail?: (id: number) => void;
};

/**
 * Runs the jobs side by side and hands each finished path to `onDone`; a failed
 * one stays, with why, until dismissed. Dismissing one still running cancels it.
 */
export function useUploads({ onDone, onFail }: Handlers) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const running = useRef(new Map<number, AbortController>());
  const previews = useRef(new Map<number, string>());
  const latest = useRef({ onDone, onFail });
  useEffect(() => {
    latest.current = { onDone, onFail };
  });
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  const drop = useCallback((id: number) => {
    setUploads((prev) => prev.filter((upload) => upload.id !== id));
    const url = previews.current.get(id);
    if (url) {
      previews.current.delete(id);
      // A beat later: the tile that drew it may still be on screen for this frame.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }, []);

  const start = useCallback(
    (jobs: UploadJob[]): number[] =>
      jobs.map((job) => {
        const id = next++;
        const patch = (change: Partial<Upload>) =>
          setUploads((prev) => prev.map((upload) => (upload.id === id ? { ...upload, ...change } : upload)));
        const controller = new AbortController();
        running.current.set(id, controller);
        const preview = job.file && IMAGE.test(job.file.type) ? URL.createObjectURL(job.file) : undefined;
        if (preview) previews.current.set(id, preview);
        setUploads((prev) => [...prev, { id, name: job.name, size: job.size, sent: 0, ...(preview ? { preview } : {}) }]);
        job
          .run((sent) => patch({ sent }), controller.signal)
          .then((path) => {
            if (controller.signal.aborted) return;
            drop(id);
            latest.current.onDone([path], id);
          })
          .catch((error: unknown) => {
            if (controller.signal.aborted) return;
            patch({ error: error instanceof Error ? error.message : String(error) });
            latest.current.onFail?.(id);
          })
          .finally(() => running.current.delete(id));
        return id;
      }),
    [drop],
  );

  const dismiss = useCallback(
    (id: number) => {
      running.current.get(id)?.abort();
      running.current.delete(id);
      drop(id);
    },
    [drop],
  );
  const busy = uploads.some((upload) => upload.error === undefined);
  /** The uploads running right now, read from the jobs themselves: a render may not have caught up yet. */
  const active = useCallback(() => [...running.current.keys()], []);

  return { uploads, start, dismiss, busy, active };
}
