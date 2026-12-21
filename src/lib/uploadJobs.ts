import { writeTempFile } from "./api";
import { showToast } from "./toasts";
import { extensionFor, pathSource, upload } from "./upload";

/** One file to send to another machine: what its chip shows, and how it goes. */
export type UploadJob = {
  name: string;
  size: number;
  /** The bytes themselves, when they are an image here: the tile draws it while it travels. */
  file?: File;
  run: (onProgress: (sent: number) => void, signal: AbortSignal) => Promise<string>;
};

/** Says a file was not attached, and why. */
export function fileRefused(name: string, error: unknown): void {
  showToast({
    title: `Could not attach ${name || "the file"}`,
    body: error instanceof Error ? error.message : String(error),
    source: "error",
    target: null,
  });
}

/** Files the clipboard or a drop handed over. */
export const fileJobs = (files: File[], env: string): UploadJob[] =>
  files.map((file) => ({
    name: file.name || "pasted file",
    size: file.size,
    file,
    run: (onProgress, signal) => writeTempFile(file, env, onProgress, signal),
  }));

/** Files the picker named on this Mac, for a machine that cannot read its disk. One that cannot be read is said and left out. */
export async function pickedJobs(paths: string[], env: string): Promise<UploadJob[]> {
  const sources = await Promise.all(
    paths.map((path) =>
      pathSource(path).catch((error: unknown) => {
        fileRefused(path.split("/").pop() ?? path, error);
        return null;
      }),
    ),
  );
  return sources
    .filter((source) => source !== null)
    .map((source) => ({
      name: source.name,
      size: source.size,
      run: (onProgress, signal) => upload(source, env, extensionFor(source.name), onProgress, signal),
    }));
}
