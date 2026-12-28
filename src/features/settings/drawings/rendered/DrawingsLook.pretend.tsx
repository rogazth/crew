import { Select } from "../../../../kit/Select";
import { useMade, type Made } from "./looks.pretend";

const MADE: { value: Made; label: string }[] = [
  { value: "soft", label: "Soft 3D" },
  { value: "front", label: "Soft 3D, front" },
];

/** To see the drawings in each of the ways, beside what Devices is looked at as. Once one is chosen this folder goes, and where Drawing.tsx and Looks.tsx ask for it. */
export function DrawingsLook() {
  const made = useMade((state) => state.made);
  return <Select label="Drawings" options={MADE} value={made} className="w-36 flex-none" onChange={(next) => useMade.setState({ made: next })} />;
}
