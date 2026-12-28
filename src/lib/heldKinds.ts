/** What the browser tells of what is held over the window is a type each, never a name. The endings of those that are not their own type's last word. */
const ENDS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/javascript": "js",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/x-zip-compressed": "zip",
  "application/gzip": "gz",
  "audio/mpeg": "mp3",
  "video/quicktime": "mov",
};

/** A name to draw a file of that type by; one that says nothing when the type does not. */
export function nameOfType(type: string): string {
  const plain = type.toLowerCase();
  const last = /^(?:image|video|audio|text|application)\/([a-z\d]{2,5})$/.exec(plain)?.[1];
  const end = ENDS[plain] ?? last;
  return end ? `file.${end}` : "file";
}
