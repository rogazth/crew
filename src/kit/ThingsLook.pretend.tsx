import { LookCorner } from "./LookCorner";
import { useThingsLook, type ThingsLook as Look } from "./things.pretend";

const LOOKS: { value: Look; label: string }[] = [
  { value: "now", label: "Now" },
  { value: "new", label: "New drawings" },
  { value: "sidebar", label: "New, sidebar too" },
];

/** To see things with each of their pictures, where the sidebar and the panel at the right are both seen. */
export function ThingsLook() {
  const look = useThingsLook((state) => state.look);
  return <LookCorner options={LOOKS} value={look} className="w-40" onChange={(look) => useThingsLook.setState({ look })} />;
}
