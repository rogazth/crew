/** Asks where, as any download, and writes the file as it is. */
export function saveBytes(bytes: Blob, file: string) {
  const url = URL.createObjectURL(bytes);
  const link = document.createElement("a");
  link.href = url;
  link.download = file;
  link.click();
  // It is read once the person says where.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
