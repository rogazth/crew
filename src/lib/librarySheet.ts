// A file drawn small, as a sheet of paper: its lines follow what it says, as bars and not letters. Sizes are a sheet's own, 52 wide.
import { extOf, kindOf, linesOf, rowsOf } from "./library";

export type Tone = "pdf" | "sheet" | "doc" | "slides" | "code" | "pack" | "sound" | "film" | "picture" | "other";

const TONES: Record<string, Tone> = Object.fromEntries(
  (
    [
      ["pdf", "pdf"],
      ["sheet", "csv tsv xls xlsx xlsm ods numbers"],
      ["doc", "md markdown txt doc docx odt rtf pages epub"],
      ["slides", "ppt pptx odp key"],
      ["pack", "zip tar gz tgz bz2 xz 7z rar dmg iso"],
      ["sound", "mp3 wav m4a aac ogg flac opus aiff"],
      ["film", "mp4 mov webm mkv avi m4v"],
      ["picture", "heic heif tif tiff psd"],
    ] as const
  ).flatMap(([tone, all]) => all.split(" ").map((ext) => [ext, tone])),
);

/** What a file is, for its colour: a few kinds, always the same. */
export function toneOf(name: string): Tone {
  const kind = kindOf(name);
  return TONES[extOf(name)] ?? (kind === "code" || kind === "picture" ? kind : "other");
}

/** `strong`: a title. `block`: a picture's place. */
export type Bar = { x: number; y: number; w: number; h: number; ink: "strong" | "soft" | "block" };
/** `path`: a shape that no bar draws. */
export type Sheet = { height: number; bars: Bar[]; path?: string };

const LEFT = 10;
const TOP = 10;
const WIDE = 32;
/** Under the last line there is room for the badge. */
const FOOT = 22;
/** Nothing goes under it. */
const END = 50;
const LOW = 58;

const bar = (x: number, y: number, w: number, ink: Bar["ink"] = "soft", h = 2): Bar => ({ x: LEFT + x, y, w, h, ink });
const round = (size: number) => Math.round(size * 10) / 10;
/** As long as the last thing on it asks for, within what looks like a sheet. */
const sheetOf = (bars: Bar[], path?: string): Sheet => ({ height: Math.max(LOW, Math.max(TOP, ...bars.map(({ y, h }) => y + h)) + FOOT), bars, ...(path && { path }) });

/** How many letters a line of a page has. */
const LETTERS = 60;

function page(words: string): Bar[] {
  const bars: Bar[] = [];
  let y = TOP;
  for (const { title, text } of linesOf(words)) {
    if (title) {
      if (bars.length > 0) y += 2;
      if (y + 3 > END) break;
      bars.push(bar(0, y, round(Math.min(WIDE, Math.max(10, (text.length / 26) * WIDE))), "strong", 3));
      y += 7;
      continue;
    }
    const item = text.trimStart().startsWith("•");
    const from = item ? 5 : 0;
    let left = Math.max(12, text.length);
    // A paragraph, however long, leaves room for what comes after it.
    for (let line = 0; line < 3 && left > 0 && y + 2 <= END; line++, y += 5) {
      if (item && line === 0) bars.push(bar(0, y, 2));
      bars.push(bar(from, y, round(Math.min(WIDE - from, (left / LETTERS) * WIDE))));
      left -= LETTERS;
    }
    if (!item) y += 1;
    if (y > END) break;
  }
  return bars;
}

const NUMBERS = /^[-+$€£]?[\d.,\s]+[%€$£]?$/;

function table(words: string): Bar[] {
  const rows = rowsOf(words, 7);
  const across = Math.min(4, Math.max(1, ...rows.map((row) => row.length)));
  const longest = Array.from({ length: across }, (_, at) => Math.min(24, Math.max(3, ...rows.map((row) => row[at]?.length ?? 0))));
  // The square root: a long column takes more, and leaves the short ones their place.
  const parts = longest.map(Math.sqrt);
  const room = WIDE - 3 * (across - 1);
  const wide = parts.map((part) => (part / parts.reduce((all, one) => all + one)) * room);
  return rows.flatMap((row, down) =>
    wide.flatMap((width, at) => {
      const text = row[at] ?? "";
      if (!text) return [];
      const w = round(Math.max(3, (0.35 + 0.65 * Math.min(1, text.length / longest[at]!)) * width));
      const x = wide.slice(0, at).reduce((all, one) => all + one + 3, 0);
      // Numbers are read from the right.
      const right = at > 0 && rows.slice(1).every((one) => !one[at] || NUMBERS.test(one[at]));
      return [bar(round(right ? x + width - w : x), TOP + down * 6, w, down === 0 ? "strong" : "soft")];
    }),
  );
}

function code(words: string): Bar[] {
  const lines = words.replaceAll("\t", "  ").split("\n");
  // As wide as its longest line, for what is written in short ones.
  const letters = Math.min(52, Math.max(24, ...lines.slice(0, 12).map((line) => line.length)));
  const bars: Bar[] = [];
  let y = TOP;
  for (const line of lines) {
    if (y + 2 > END) break;
    const text = line.trim();
    // One line between two parts is enough to part them.
    if (!text) {
      if (bars.length > 0 && bars.at(-1)!.y === y - 5) y += 3;
      continue;
    }
    const from = Math.min(14, ((line.length - line.trimStart().length) / letters) * WIDE * 1.4);
    bars.push(bar(round(from), y, round(Math.min(WIDE - from, Math.max(2, (text.length / letters) * WIDE)))));
    y += 5;
  }
  return bars;
}

const lines = (from: number, ...wide: number[]) => wide.map((w, at) => bar(0, from + at * 6, w));

/** One whose words can't be read is drawn as its kind is. */
const PLAIN: Record<Tone, () => Sheet> = {
  pdf: () => sheetOf([bar(0, TOP, WIDE, "block", 14), ...lines(TOP + 20, 32, 27, 32, 14)]),
  sheet: () => sheetOf(Array.from({ length: 21 }, (_, at) => bar((at % 3) * 11.5, TOP + Math.floor(at / 3) * 6, 9, at < 3 ? "strong" : "soft"))),
  doc: () => sheetOf([bar(0, TOP, 20, "strong", 3), ...lines(TOP + 8, 32, 32, 24, 32, 29, 12)]),
  slides: () => sheetOf([bar(0, TOP, WIDE, "block", 19), bar(4, TOP + 5, 14, "strong", 3), bar(4, TOP + 11, 20), ...lines(TOP + 25, 32, 18)]),
  code: () => sheetOf([bar(0, TOP, 18), bar(4, TOP + 5, 24), bar(8, TOP + 10, 16), bar(8, TOP + 15, 20), bar(4, TOP + 20, 12), bar(0, TOP + 25, 5), bar(0, TOP + 33, 22), bar(4, TOP + 38, 16)]),
  pack: () => sheetOf([...Array.from({ length: 8 }, (_, at) => bar(at % 2 ? 16 : 12, TOP - 6 + at * 4, 4, "strong")), bar(11.5, TOP + 27, 9, "strong", 11)]),
  sound: () => sheetOf([5, 12, 20, 9, 26, 16, 30, 12, 22, 8, 4].map((h, at) => ({ ...bar(at * 3, TOP + 20 - h / 2, 1.6, "strong", h) }))),
  film: () => sheetOf([bar(0, TOP, WIDE, "block", 24), ...lines(TOP + 31, 32, 16)], "M23 16.500v11l9-5.500z"),
  picture: () => sheetOf([bar(0, TOP, WIDE, "block", 26), ...lines(TOP + 33, 20)], "M12 33l8-10 6 7 4-4 10 7z"),
  other: () => sheetOf(lines(TOP, 32, 32, 22, 32, 28, 14)),
};

/** The sheet of a file, by its first words. Undefined, it is blank until they come; null, they can't be read. */
export function sheetFor(name: string, words: string | null | undefined): Sheet {
  const kind = kindOf(name);
  if (kind === "other" || kind === "picture" || words === null) return PLAIN[toneOf(name)]();
  if (words === undefined) return { height: 72, bars: [] };
  const bars = kind === "table" ? table(words) : kind === "code" ? code(words) : page(words);
  // Whatever it says, it is as high as while it was blank: nothing jumps.
  return { height: 72, bars };
}
