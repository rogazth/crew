import type { CSSProperties, ReactNode } from "react";
import "./fan.css";

/** The first is in the middle and over the rest, and each next one farther out. */
const PLACES = [0, -1, 1, -2, 2];
const GROUND = "dark:has-data-[ground=light]:bg-[#fff] not-dark:has-data-[ground=dark]:bg-[#1c1c1d]";
const COUNT = 5;

/** Pictures of 24 as a hand of cards, which opens while what adds one is pointed at (fan.css). */
export function Fan({ cards }: { cards: readonly { key: string; picture: ReactNode }[] }) {
  const hand = cards.slice(0, COUNT);
  // An even hand has no card in the middle.
  const aside = hand.length % 2 === 0 ? 0.5 : 0;
  return (
    <span aria-hidden className="fan relative block h-24 flex-none">
      {hand.map(({ key, picture }, index) => (
        <span
          key={key}
          style={{ "--at": PLACES[index]! + aside, zIndex: COUNT - index } as CSSProperties}
          className={`fan-card absolute top-3.5 left-[calc(50%-24px)] grid h-15 w-12 place-items-center rounded-r3 bg-card shadow-float ${GROUND}`}
        >
          {picture}
        </span>
      ))}
    </span>
  );
}
