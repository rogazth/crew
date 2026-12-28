import { AppTile } from "../../../kit/AppRow";
import { Thing } from "../../../kit/Thing";

type TileProps = { local: boolean; off?: boolean; size?: number };

/** A machine's picture: this computer, or another one. One that is off has no colour. */
export const MachineTile = ({ local, off = false, size = 32 }: TileProps) => (
  <AppTile size={size}>
    <span className={off ? "opacity-55 grayscale" : undefined}>
      <Thing name={local ? "laptop" : "server"} size={size * 0.65} />
    </span>
  </AppTile>
);
