import { LookCorner } from "../../kit/LookCorner";
import type { Option } from "../../kit/Select";
import { useMedia } from "../../kit/useMedia";
import { PHONE } from "../../lib/media";
import { useShape, type Shape } from "./shape.pretend";

const SHAPES: Option<Shape>[] = [
  { value: "tiles", label: "Tiles" },
  { value: "groups", label: "Groups" },
];

/** To go from one shape of the palette to the other, while it is open. Not on a phone, where the palette is all there is and it would cover it. */
export function ShapeLook() {
  const shape = useShape((state) => state.shape);
  const phone = useMedia(PHONE);
  return !phone && <LookCorner options={SHAPES} value={shape} className="w-24" onChange={(shape) => useShape.setState({ shape })} />;
}
