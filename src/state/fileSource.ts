import { client } from "../lib/client";
import { typeOf, type FileSource } from "../lib/fileViews";
import { fileOf } from "../lib/paths";
import { PRETENDS } from "../lib/pretend";
import { readFile } from "../lib/readFile";
import { addressIn } from "./browserFiles";
import * as acted from "./pretendFiles.pretend";

/** What is compared of a file to tell whether it is another: each of these types says at an end where everything in it is. */
const END = 16 * 1024;

/** `turn`: another one for the same file once it is another, so what was kept of its address is not taken for it. */
export function sourceOf(envId: string, path: string, turn = 0): FileSource {
  const piece = (offset: number) => client.request<{ size: number; data: string }>("read_file_range", { path, offset, length: END }, envId);
  return {
    address: async () => {
      if (PRETENDS && (await acted.holds(envId, path))) return null;
      const address = await addressIn(path, envId);
      return address && `${address}?${turn}`;
    },
    bytes: (signal) => readFile(path, envId, { type: typeOf(fileOf(path)), signal, urgent: true }),
    stamp: async () => {
      const first = await piece(0);
      const last = first.size > END ? await piece(first.size - END) : null;
      return `${first.size}:${first.data}:${last?.data ?? ""}`;
    },
  };
}
