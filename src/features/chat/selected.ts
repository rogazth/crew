const ANSWER = '[data-by="agent"] :is(.talk-text, .talk-fill)';

const elementOf = (node: Node) => (node instanceof Element ? node : node.parentElement);

/** What is selected in a chat, if all of it is of its answers. */
export function saidIn(view: Element, selection: Selection | null): string | null {
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!view.contains(range.commonAncestorContainer) || !elementOf(range.startContainer)?.closest(ANSWER)) return null;
  const ends = elementOf(range.endContainer);
  if (!ends?.closest(ANSWER)) {
    // Three clicks take a paragraph, and end where the next thing starts.
    const rest = range.cloneRange();
    const row = ends?.closest("[data-row]");
    if (!row) return null;
    rest.setStart(row, 0);
    if (rest.toString().trim()) return null;
  }
  for (let row = elementOf(range.startContainer)!.closest("[data-row]"); row && range.comparePoint(row, 0) <= 0; row = row.nextElementSibling)
    if (row.matches('[data-by="me"]') && !row.contains(range.endContainer)) return null;
  return selection.toString().replace(/\n{3,}/g, "\n\n").trim() || null;
}
