// What pdf.js reads besides the PDF: the CMaps that map a CJK font's codes to
// characters, and the standard fonts for a PDF that names one without
// embedding it. The app's window loads from disk and may not fetch, so each
// file is a module of its own, imported the first time a PDF needs it.

import { bytesOf } from "./filePreview";

const CMAPS = import.meta.glob<string>("/node_modules/pdfjs-dist/cmaps/*.bcmap", { query: "?inline", import: "default" });
const FONTS = import.meta.glob<string>("/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}", { query: "?inline", import: "default" });

const SOURCES: Record<string, { dir: string; files: Record<string, () => Promise<string>> }> = {
  cMapUrl: { dir: "/node_modules/pdfjs-dist/cmaps/", files: CMAPS },
  standardFontDataUrl: { dir: "/node_modules/pdfjs-dist/standard_fonts/", files: FONTS },
};

/**
 * pdf.js's `BinaryDataFactory`, answered from the bundle instead of the
 * network. Its URLs only have to be set for pdf.js to ask; they are never
 * fetched.
 */
export class PdfAssets {
  constructor(_options: unknown) {}

  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const source = SOURCES[kind];
    const load = source?.files[`${source.dir}${filename}`];
    if (!load) throw new Error(`No ${kind} file ${filename}`);
    const url = await load();
    return bytesOf(url.slice(url.indexOf(",") + 1));
  }
}

/** The options that make pdf.js ask `PdfAssets` for its CMaps and fonts. */
export const PDF_ASSET_OPTIONS = {
  BinaryDataFactory: PdfAssets,
  useWorkerFetch: false,
  cMapUrl: "crew-pdf/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "crew-pdf/standard_fonts/",
} as const;
