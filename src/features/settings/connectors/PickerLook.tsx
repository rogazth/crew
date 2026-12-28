import { useChosenLook, type ChosenLook } from "../../../kit/chosenLook";
import { LookCorner } from "../../../kit/LookCorner";

const LOOKS: { value: ChosenLook; label: string }[] = [
  { value: "checkbox", label: "Checkbox" },
  { value: "filled", label: "Filled" },
];

/** To see both ways a list can show what is chosen, in the workspaces of an account. Only while the window is developed: once the person chooses, this
 *  file and where it is used go, and kit/chosenLook.ts with them. */
export function PickerLook() {
  const look = useChosenLook((state) => state.look);
  return <LookCorner options={LOOKS} value={look} className="w-32" onChange={(look) => useChosenLook.setState({ look })} />;
}
