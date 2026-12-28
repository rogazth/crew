import { Mark } from "../../../kit/Mark";
import { tintOf } from "./tint";

/** A provider's picture. */
export const ProviderTile = ({ id, size = 32 }: { id: string; size?: number }) => (
  <span aria-hidden style={{ width: size, height: size, background: tintOf(id) }} className="grid flex-none place-items-center rounded-r2">
    <span style={{ scale: size / 26 }}>
      <Mark provider={id} />
    </span>
  </span>
);
