import { readBook, type BookSheet } from "./book";
import { NotRead } from "./fileProblem";

export type BookRead = { sheets: BookSheet[] } | { failed: "damaged" | "large" };

self.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
  readBook(new Uint8Array(data)).then(
    (sheets) => self.postMessage({ sheets } satisfies BookRead),
    (failure: unknown) => self.postMessage({ failed: failure instanceof NotRead ? "damaged" : "large" } satisfies BookRead),
  );
};
