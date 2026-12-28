import { NotRead } from "./fileProblem";

/** The most that one of these may be once it is opened: a few bytes can hold as many as they want. */
const MOST = 512 * 1024 * 1024;
const END = 0x06054b50;
const ENTRY = 0x02014b50;
/** An office file that has a password, and the ones of before 2007, begin as this instead. */
const SEALED = 0xd0cf11e0;

/** Reads what an office file says is in it, before anything opens it. */
export function checkOffice(bytes: ArrayBuffer): void {
  const view = new DataView(bytes);
  if (view.byteLength > 4 && view.getUint32(0) === SEALED) throw new NotRead("password");
  let end = view.byteLength - 22;
  const least = Math.max(0, end - 0xffff);
  while (end >= least && view.getUint32(end, true) !== END) end -= 1;
  if (end < least || end < 0) throw new NotRead("damaged");
  let at = view.getUint32(end + 16, true);
  let opened = 0;
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    if (at + 46 > view.byteLength || view.getUint32(at, true) !== ENTRY) throw new NotRead("damaged");
    opened += view.getUint32(at + 24, true);
    at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  if (opened > MOST) throw new Error("Too large once opened");
}
