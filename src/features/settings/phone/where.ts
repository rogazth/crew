import { useEffect, useState } from "react";
import { LOCAL } from "../../../lib/client/registry";
import { NOBODY } from "../../../state/looks";
import { isHere, machineName } from "../../../state/machines";

/** Where something has to be done, for a person: this computer, or the name of the one that lets phones in. */
export function useWhere(envId: string): string {
  const [here, setHere] = useState(true);
  useEffect(() => {
    let left = false;
    void isHere(LOCAL).then((is) => !left && setHere(is));
    return () => void (left = true);
  }, []);
  return envId === NOBODY || (envId === LOCAL && here) ? "this computer" : machineName(envId);
}
