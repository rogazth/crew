import { useState } from "react";

/** Whether the dialog is a face's page now, and whether it was: then the keys go back to what opens it. */
export function useFacePage(open: boolean, facing: boolean) {
  const page = facing;
  const [lands, setLands] = useState(false);
  if (lands !== (open && (page || lands))) setLands(!lands);
  return { page, lands };
}
