const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** A bot's "new bubble": three or more hyphens from the start of the line and nothing after them but spaces. */
const CUT = /^-{3,}[ \t]*$/;
/** A last line that is still only marks: it may turn into a cut, a list or a rule. */
const PARTIAL = /^ {0,3}[-*_ \t]+$/;

const closes = (line: string, fence: string) => {
  const mark = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)?.[1];
  return mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length;
};

/** A bot's message as the bubbles it is made of. While it is being written its last line waits, if it could still become a cut. */
export function bubblesOf(text: string, growing = false): string[] {
  const parts: string[][] = [[]];
  let fence: string | null = null;
  const lines = text.split("\n");
  lines.forEach((line, at) => {
    if (fence === null) {
      fence = FENCE.exec(line)?.[1] ?? null;
      if (fence === null && CUT.test(line)) {
        parts.push([]);
        return;
      }
      if (fence === null && growing && at === lines.length - 1 && PARTIAL.test(line)) return;
    } else if (closes(line, fence)) fence = null;
    parts.at(-1)!.push(line);
  });
  return parts.map((part) => part.join("\n").trim()).filter(Boolean);
}
