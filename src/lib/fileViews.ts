import { extOf } from "./library";

/** What shows a file that is neither text nor a picture (kit/view). */
export type FileViewer = "sound" | "film" | "pdf" | "word" | "slides" | "book";

/** The types that are shown, by who does, and what each is called where its bytes go without a name. */
const TYPES: Record<FileViewer, Record<string, string>> = {
  sound: { mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac" },
  film: { mp4: "video/mp4", m4v: "video/mp4", mov: "video/mp4", webm: "video/webm", ogv: "video/ogg" },
  pdf: { pdf: "application/pdf" },
  word: { docx: "" },
  slides: { pptx: "" },
  book: { xlsx: "", xlsm: "", ods: "" },
};
const VIEWERS = new Map(Object.entries(TYPES).flatMap(([viewer, types]) => Object.entries(types).map(([ext, type]) => [ext, { viewer: viewer as FileViewer, type }] as const)));

export const viewOf = (name: string): FileViewer | null => VIEWERS.get(extOf(name))?.viewer ?? null;
export const typeOf = (name: string): string => VIEWERS.get(extOf(name))?.type ?? "";

/** Where what shows a file gets it from (state/fileSource.ts). */
export type FileSource = {
  /** An address that is read a part at a time. Null where nothing serves one. */
  address: () => Promise<string | null>;
  bytes: (signal: AbortSignal) => Promise<Blob>;
  /** Another one once the file is another. */
  stamp: () => Promise<string>;
};
