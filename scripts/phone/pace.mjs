// What the phone's page reported of its frames (src/shell/phone/pace.ts), read back.
// One row for each page and each kind of move, with an agent writing and without.
//
//   node scripts/phone/pace.mjs [file]
//
// The file is ~/.crew-dev/phone-pace.jsonl when none is named. fps is the median
// of the moves' frames a second. p95 is the median of their 95th gaps, and worst
// is the worst gap, both in ms. at is the median of how far into a move its worst
// gap began, of the moves whose worst was over 33 ms: where the pause is.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const file = process.argv[2] || join(homedir(), ".crew-dev/phone-pace.jsonl");
const ORDER = ["chat", "list", "scroll", "pass", "drawer"];

if (!existsSync(file)) {
  console.error(`pace: no log at ${file}`);
  process.exit(1);
}

const groups = new Map();
for (const line of readFileSync(file, "utf8").split("\n")) {
  if (!line) continue;
  let batch;
  try {
    batch = JSON.parse(line);
  } catch {
    continue;
  }
  const page = typeof batch.release === "string" ? batch.release : "-";
  for (const move of batch.moves ?? []) {
    if (!move || typeof move.ms !== "number" || move.ms <= 0 || typeof move.frames !== "number") continue;
    const agent = move.writing === 1 ? "yes" : "no";
    const key = `${page}\t${move.kind}\t${agent}`;
    const group = groups.get(key) ?? { page, kind: String(move.kind), agent, fps: [], p95: [], worst: [], at: [] };
    group.fps.push((move.frames * 1000) / move.ms);
    if (typeof move.p95 === "number") group.p95.push(move.p95);
    if (typeof move.worst === "number") group.worst.push(move.worst);
    if (typeof move.at === "number" && move.worst > 33) group.at.push(move.at);
    groups.set(key, group);
  }
}

const rows = [...groups.values()].sort((a, b) => a.page.localeCompare(b.page) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.agent === "yes") - (b.agent === "yes"));

const shown = rows.map((group) => ({
  page: group.page,
  move: group.kind,
  writing: group.agent,
  n: String(group.fps.length),
  fps: String(Math.round(median(group.fps))),
  p95: group.p95.length ? median(group.p95).toFixed(1) : "-",
  worst: group.worst.length ? Math.max(...group.worst).toFixed(1) : "-",
  at: group.at.length ? String(Math.round(median(group.at))) : "-",
}));

const head = { page: "page", move: "move", writing: "writing", n: "n", fps: "fps", p95: "p95", worst: "worst", at: "at" };
const width = (key) => Math.max(head[key].length, ...shown.map((row) => row[key].length));
const keys = ["page", "move", "writing", "n", "fps", "p95", "worst", "at"];
const line = (row) => keys.map((key) => (key === "page" || key === "move" || key === "writing" ? row[key].padEnd(width(key)) : row[key].padStart(width(key)))).join("  ");
console.log([line(head), ...shown.map(line)].join("\n"));

/** The middle of a list. Of an even one, halfway between the two in the middle. */
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
