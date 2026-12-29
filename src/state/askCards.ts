const cards = new Set<HTMLElement>();
const heard = new Set<() => void>();
const tell = () => heard.forEach((act) => act());

/** The cards that wait for the person's answer, wherever they are drawn: nothing of the window's own may lie on them. */
export const askCards: ReadonlySet<HTMLElement> = cards;

/** The `ref` of one of them. */
export function askCard(card: HTMLElement | null) {
  if (!card) return;
  cards.add(card);
  tell();
  return () => {
    cards.delete(card);
    tell();
  };
}

export function onAskCards(act: () => void): () => void {
  heard.add(act);
  return () => void heard.delete(act);
}
