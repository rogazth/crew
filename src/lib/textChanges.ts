/** A stretch of lines of the first text, and the ones that take its place. */
export type LineChange = { from: number; to: number; lines: readonly string[] };

/** Past this many differences they are no longer told apart: what is between the first and the last is changed whole. */
const MOST = 800;

/** What makes one text into the other, by lines, so that whoever is reading it stays where they are. */
export function lineChanges(a: readonly string[], b: readonly string[]): LineChange[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const [from, to] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  if (from.length === 0 && to.length === 0) return [];
  if (from.length === 0 || to.length === 0) return [{ from: start, to: start + from.length, lines: to }];
  return (between(from, to) ?? [{ from: 0, to: from.length, lines: to }]).map((change) => ({ ...change, from: change.from + start, to: change.to + start }));
}

/** Myers' shortest way from one to the other; null when it is too long to be worth finding. */
function between(a: readonly string[], b: readonly string[]): LineChange[] | null {
  const far = new Map<number, number>([[1, 0]]);
  const steps: Map<number, number>[] = [];
  for (let apart = 0; apart <= Math.min(MOST, a.length + b.length); apart += 1) {
    steps.push(new Map(far));
    for (let line = -apart; line <= apart; line += 2) {
      const down = line === -apart || (line !== apart && (far.get(line - 1) ?? -1) < (far.get(line + 1) ?? -1));
      let x = down ? far.get(line + 1)! : far.get(line - 1)! + 1;
      while (x < a.length && x - line < b.length && a[x] === b[x - line]) x += 1;
      far.set(line, x);
      if (x >= a.length && x - line >= b.length) return walkBack(steps, a, b);
    }
  }
  return null;
}

function walkBack(steps: readonly Map<number, number>[], a: readonly string[], b: readonly string[]): LineChange[] {
  let [x, y] = [a.length, b.length];
  const changes: { from: number; to: number; first: number; last: number }[] = [];
  for (let apart = steps.length - 1; apart > 0; apart -= 1) {
    const far = steps[apart]!;
    const line = x - y;
    const down = line === -apart || (line !== apart && (far.get(line - 1) ?? -1) < (far.get(line + 1) ?? -1));
    const fromX = far.get(down ? line + 1 : line - 1)!;
    const fromY = fromX - (down ? line + 1 : line - 1);
    const [toX, toY] = down ? [fromX, fromY + 1] : [fromX + 1, fromY];
    const next = changes[0];
    if (next?.from === toX && next.first === toY) Object.assign(next, { from: fromX, first: fromY });
    else changes.unshift({ from: fromX, to: toX, first: fromY, last: toY });
    [x, y] = [fromX, fromY];
  }
  return changes.map(({ from, to, first, last }) => ({ from, to, lines: b.slice(first, last) }));
}
