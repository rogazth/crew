import { useState } from "react";
import { useEditor } from "./whichEditor.pretend";

/** Whether the dialog is a face's page now, for the editor that is one, and whether it was: then the keys go back to what opens it. */
export function useFacePage(open: boolean, facing: boolean) {
  const page = useEditor() === "b" && facing;
  const [lands, setLands] = useState(false);
  if (lands !== (open && (page || lands))) setLands(!lands);
  return { page, lands };
}
