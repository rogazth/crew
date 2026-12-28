import type { CSSProperties } from "react";
import { Logo } from "../../../kit/Logo";
import "./apps.css";

export type Card = { name: string; logo: string | null };

/** The first is in the middle and over the rest, and each next one farther out. */
const PLACES = [0, -1, 1, -2, 2];
const GROUND = "dark:has-data-[ground=light]:bg-[#fff] not-dark:has-data-[ground=dark]:bg-[#1c1c1d]";
const COUNT = 5;

/** Apps as a hand of cards, which opens while what adds one is pointed at (apps.css). */
export function AppsFan({ cards }: { cards: readonly Card[] }) {
  return (
    <span aria-hidden className="apps-fan relative block h-24 flex-none">
      {cards.slice(0, COUNT).map(({ name, logo }, index) => (
        <span
          key={name}
          style={{ "--at": PLACES[index], zIndex: COUNT - index } as CSSProperties}
          className={`apps-card absolute top-3.5 left-[calc(50%-24px)] grid h-15 w-12 place-items-center rounded-r3 bg-card shadow-float ${GROUND}`}
        >
          <Logo name={name} image={logo} size={24} />
        </span>
      ))}
    </span>
  );
}
