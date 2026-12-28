import { Popover } from "@base-ui/react/popover";
import { useEffect } from "react";
import { PopCard } from "../../kit/PopCard";
import { Rings } from "../../kit/Rings";
import { providerName } from "../../lib/models";
import { inkOf, leftSaid, plansInUse, pointsOf, ringsOf, type Left } from "../../lib/plans";
import { useLeft, watchPlans } from "../../state/plans";
import { useProviders, watchProviders } from "../../state/providerAccounts";
import { useMinute } from "../routines/useMinute";
import { PlanCard } from "./PlanCard";

const nameOf = ({ account, provider }: Left) => account ?? providerName(provider);

/** What is left of the providers' plans, at the sidebar's foot: a ring for each, one inside the other, and all their accounts and limits on a press. Until something is known there is nothing. */
export function UsageButton({ workspaceId }: { workspaceId: string }) {
  const now = useMinute();
  useEffect(() => watchPlans(workspaceId), [workspaceId]);
  const plans = useLeft(workspaceId, now);
  const several = plans.some(({ account }) => account !== null);
  // Which of them the workspace runs on.
  useEffect(() => (several ? watchProviders() : undefined), [several]);
  const accounts = useProviders((state) => state.accounts);
  if (plans.length === 0) return null;
  const inUse = plansInUse(plans, accounts, workspaceId);
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`Usage: ${inUse.map((plan) => `${providerName(plan.provider)} ${leftSaid(plan.left).toLowerCase()}`).join(", ")}`}
        data-tip={`${inUse.map((plan) => `${providerName(plan.provider)} ${pointsOf(plan.left)}%`).join(", ")} left`}
        className="no-drag relative mr-auto grid size-8 flex-none place-items-center rounded-r2 transition-colors duration-120 hover:bg-on aria-expanded:bg-on"
      >
        <Rings rings={ringsOf(inUse).map(({ key, provider, left }) => ({ key, filled: left, ink: inkOf(provider) }))} />
        {inUse.some(({ left }) => left <= 0) && <i aria-hidden className="absolute -top-px -right-px size-[7px] rounded-full bg-bad shadow-[0_0_0_1.5px_var(--ground)]" />}
      </Popover.Trigger>
      <PopCard label="Usage" className="w-72">
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-2.5 [scrollbar-width:none]">
          {plans.map((plan) => (
            <PlanCard key={plan.key} plan={plan} name={nameOf(plan)} now={now} />
          ))}
        </div>
      </PopCard>
    </Popover.Root>
  );
}
