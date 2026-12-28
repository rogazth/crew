import { Icon } from "../../../kit/Icon";
import { IconButton } from "../../../kit/IconButton";
import { useProviders, type ProviderAccount } from "../../../state/providerAccounts";
import { showToast } from "../../../state/toasts";

/** Which of a provider's accounts agents use: a full star, or one to press that makes it so. */
export function DefaultStar({ account }: { account: ProviderAccount }) {
  const ways = useProviders((state) => state.ways)!;
  if (account.isDefault)
    return (
      <span role="img" aria-label="Default" data-tip="Default" className="grid size-7 flex-none place-items-center text-t2">
        <Icon name="star-full" />
      </span>
    );
  const make = async () => {
    const problem = await ways.makeDefault(account);
    if (problem) showToast({ title: "The default did not change", text: problem, failed: true, about: "default-account" });
  };
  return <IconButton icon="star" label="Make default" onClick={() => void make()} />;
}
