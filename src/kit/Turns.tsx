import { Component } from "react";
import { switchCard } from "./drawers";

type TurnsProps = {
  /** What is in the card; another one is another card. */
  of: string | null;
  /** It is come back to. */
  back: boolean;
  /** Null: it is no drawer, and nothing turns. */
  card: () => HTMLElement | null;
};

/** Beside what a card of a phone has in it: sees all of the card as it was before any of it changes, its title too, which only a class is told of. */
export class Turns extends Component<TurnsProps> {
  override getSnapshotBeforeUpdate(before: TurnsProps) {
    const card = before.of === this.props.of ? null : this.props.card();
    return card && switchCard(card, this.props.back);
  }
  override componentDidUpdate(_: TurnsProps, __: object, turn: (() => void) | null) {
    turn?.();
  }
  override render() {
    return null;
  }
}
