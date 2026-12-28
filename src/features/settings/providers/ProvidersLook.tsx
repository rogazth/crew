import { Select } from "../../../kit/Select";
import { useProviders, type ProvidersLook as Look } from "../../../state/providerAccounts";

// eslint-disable-next-line no-restricted-syntax -- asked for by the person: the one control that says it, and only while the window is developed.
const NAME = "Preview";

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
  if (!look) return null;
  return (
    <div className="fixed right-6 bottom-5 z-20 flex items-center gap-2 rounded-r3 bg-card py-1.5 pr-1.5 pl-3 text-label text-t3 shadow-float in-data-phone:right-4 in-data-phone:bottom-[calc(16px+env(safe-area-inset-bottom))]">
      {NAME}
      <Select label={NAME} options={LOOKS} value={isEmpty ? "none" : look.missing ? "missing" : "accounts"} className="w-36" onChange={look.show} />
    </div>
  );
}
