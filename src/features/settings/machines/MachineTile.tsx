import laptop from "../../../assets/things/laptop.svg";
import phone from "../../../assets/things/phone.svg";
import server from "../../../assets/things/server.svg";
import { AppTile } from "../../../kit/AppRow";

type TileProps = { off?: boolean; size?: number };
const Pictured = ({ image, off = false, size = 32 }: TileProps & { image: string }) => (
  <AppTile size={size}>
    <img src={image} width={size * 0.65} height={size * 0.65} alt="" draggable={false} className={`block ${off ? "opacity-55 grayscale" : ""}`} />
  </AppTile>
);

/** A machine's picture: this computer, or another one. One that is off has no colour. */
export const MachineTile = ({ local, ...rest }: TileProps & { local: boolean }) => <Pictured image={local ? laptop : server} {...rest} />;
export const PhoneTile = (props: TileProps) => <Pictured image={phone} {...props} />;
