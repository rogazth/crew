import { Button } from "../../../kit/Button";
import { useLanding } from "../../../kit/useLanding";
import type { Provider } from "../../../lib/models";
import { useProviders } from "../../../state/providerAccounts";
import { goInSettings } from "../../../state/settings";
import { ProviderTile } from "./ProviderTile";
import { SignInButton } from "./SignInButton";
import { SignInState } from "./SignInState";

/** A provider the person has no account with. All of it opens its machines. */
export function OtherProvider({ provider: { id, name }, from }: { provider: Provider; from: boolean }) {
  const land = useLanding<HTMLButtonElement>(from);
  const goes = useProviders((state) => id in state.flows);
  return (
    <div role="listitem" className="relative flex min-w-0 flex-col gap-3 rounded-r3 bg-card p-3 shadow-lift">
      <button ref={land} type="button" aria-label={name} className="absolute inset-0 rounded-r3 transition-colors duration-120 hover:bg-hover" onClick={() => goInSettings(id)} />
      <div className="pointer-events-none relative flex min-h-8 min-w-0 items-center gap-3 [&_button]:[--card:var(--raised)] [&_button]:pointer-events-auto">
        <ProviderTile id={id} />
        <span className="min-w-0 flex-1 truncate font-medium text-t1">{name}</span>
        {!goes && (
          <SignInButton
            provider={id}
            button={
              <Button small aria-label={`Sign in to ${name}`}>
                Sign in
              </Button>
            }
          />
        )}
      </div>
      {goes && (
        <div className="relative [--card:var(--raised)]">
          <SignInState flowKey={id} name={name} />
        </div>
      )}
    </div>
  );
}
