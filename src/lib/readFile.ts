import { client } from "./client";
import { CHUNK, UploadWindow } from "./upload";

/** The most that is read of one picture. Bigger ones are a file to open, not something to look at in a chat. */
export const MOST = 64 * 1024 * 1024;

type Range = { size: number; data: string };
/** `urgent`: the person waits for it, so its pieces go before the others'. */
type Going = { signal: AbortSignal; urgent: boolean | undefined };
type Options = { type?: string; signal?: AbortSignal; urgent?: boolean };

/** What is being read of one machine. All of it shares one socket with what is said there, so a window as an upload's holds back how much is on its way. */
class Line {
  private readonly window = new UploadWindow();
  private out = 0;
  private readonly waiting: { go: () => void; urgent: boolean }[] = [];

  async piece(envId: string, path: string, offset: number, { signal, urgent = false }: Going): Promise<Range> {
    if (this.out >= this.window.size) await new Promise<void>((go) => this.waiting.push({ go, urgent }));
    else this.out += 1;
    try {
      signal.throwIfAborted();
      const started = performance.now();
      const before = this.window.delivered;
      this.window.sent(started);
      const range = await client.request<Range>("read_file_range", { path, offset, length: CHUNK }, envId);
      const now = performance.now();
      this.window.acked(now, range.data.length, now - started, before);
      return range;
    } finally {
      this.out -= 1;
      while (this.out < this.window.size && this.waiting.length > 0) {
        const urgent = this.waiting.findIndex((one) => one.urgent);
        this.out += 1;
        this.waiting.splice(Math.max(0, urgent), 1)[0]!.go();
      }
    }
  }
}

const lines = new Map<string, Line>();
const lineOf = (envId: string) => lines.get(envId) ?? lines.set(envId, new Line()).get(envId)!;

type Decoder = { fromBase64?: (data: string) => Uint8Array<ArrayBuffer> };
const bytesOf = (data: string) => (Uint8Array as Decoder).fromBase64?.(data) ?? Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));

/** A whole file of a machine, in small pieces: in one, everything else that machine says would wait behind it. */
export async function readFile(path: string, envId: string, { type = "", signal, urgent }: Options = {}): Promise<Blob> {
  const line = lineOf(envId);
  // A piece that does not come ends the rest.
  const stop = new AbortController();
  const options = { signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal, urgent };
  try {
    const first = await line.piece(envId, path, 0, options);
    if (first.size > MOST) throw new Error("The picture is too large to show");
    const offsets = Array.from({ length: Math.max(0, Math.ceil(first.size / CHUNK) - 1) }, (_, at) => (at + 1) * CHUNK);
    const rest = await Promise.all(offsets.map(async (offset) => bytesOf((await line.piece(envId, path, offset, options)).data)));
    return new Blob([bytesOf(first.data), ...rest], { type });
  } catch (failure) {
    stop.abort(failure);
    throw failure;
  }
}
