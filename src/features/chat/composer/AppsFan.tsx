import { Fan } from "../../../kit/Fan";
import { Logo } from "../../../kit/Logo";

export type Card = { name: string; logo: string | null };

/** Apps as a hand of cards. */
export const AppsFan = ({ cards }: { cards: readonly Card[] }) => <Fan cards={cards.map(({ name, logo }) => ({ key: name, picture: <Logo name={name} image={logo} size={24} /> }))} />;
