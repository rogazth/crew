import laptop from "../../../assets/things/laptop.svg";
import server from "../../../assets/things/server.svg";
import { AppTile } from "../../../kit/AppRow";

type TileProps = { local: boolean; off?: boolean; size?: number };

/** A machine's picture: this computer, or another one. One that is off has no colour. */
export const MachineTile = ({ local, off = false, size = 32 }: TileProps) => (
  <AppTile size={size}>
    <img src={local ? laptop : server} width={size * 0.65} height={size * 0.65} alt="" draggable={false} className={`block ${off ? "opacity-55 grayscale" : ""}`} />
  </AppTile>
);
