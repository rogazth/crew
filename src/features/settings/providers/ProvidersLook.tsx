import { useProviders, type ProvidersLook as Look } from "../../../state/providerAccounts";
import { LookCorner } from "../../../kit/LookCorner";

const LOOKS: { value: Look; label: string }[] = [
  { value: "accounts", label: "Accounts" },
  { value: "none", label: "No providers" },
  { value: "missing", label: "Not installed" },
];

/** To see Providers in the ways that can't be brought about at will. Only while the window is developed: to take it out, this file and where it is used
 *  go, and `look` of state/providerAccounts.ts with them. */
export function ProvidersLook() {
  const look = useProviders((state) => state.look);
  const isEmpty = useProviders((state) => state.accounts.length === 0);
  return look && <LookCorner options={LOOKS} value={isEmpty ? "none" : look.missing ? "missing" : "accounts"} className="w-36" onChange={look.show} />;
}
