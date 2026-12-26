const starts = (bytes: Buffer, magic: string, at = 0) => bytes.toString("latin1", at, at + magic.length) === magic;

/** Past what comes before an SVG's own tag. An XML declaration and comments may. */
function isSvg(bytes: Buffer): boolean {
  let text = bytes.toString("utf8", 0, 4096).trimStart();
  for (;;) {
    const end = text.startsWith("<?") ? "?>" : text.startsWith("<!--") ? "-->" : null;
    if (!end) return /^<(?:!doctype\s+)?svg[\s>]/i.test(text);
    const at = text.indexOf(end);
    if (at < 0) return false;
    text = text.slice(at + end.length).trimStart();
  }
}

/** What image a site's icon is, by what is in it: many servers send one as a plain file, or a page in place of one that is missing. */
export function iconType(bytes: Buffer): string | null {
  if (starts(bytes, "\0\0\x01\0")) return "image/x-icon";
  if (starts(bytes, "\x89PNG")) return "image/png";
  if (starts(bytes, "\xff\xd8\xff")) return "image/jpeg";
  if (starts(bytes, "GIF8")) return "image/gif";
  if (starts(bytes, "RIFF") && starts(bytes, "WEBP", 8)) return "image/webp";
  if (starts(bytes, "ftypavif", 4)) return "image/avif";
  if (starts(bytes, "BM")) return "image/bmp";
  return isSvg(bytes) ? "image/svg+xml" : null;
}
