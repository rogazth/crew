import { Popover } from "@base-ui/react/popover";
import { useEffect, useState } from "react";
import { Icon } from "../../kit/Icon";
import { PopCard } from "../../kit/PopCard";
import { providerName } from "../../lib/models";
import { glanceOf, glanceSaid, plansInUse, type Left } from "../../lib/plans";
import { useLeft, watchPlans } from "../../state/plans";
import { useProviders, watchProviders } from "../../state/providerAccounts";
import { openSettings } from "../../state/settings";
import { useMinute } from "../routines/useMinute";
import { PlanCard } from "./PlanCard";
import { UsageBars } from "./UsageBars";

const nameOf = ({ account, provider }: Left) => account ?? providerName(provider);

/** What is left of the providers' plans, at the sidebar's foot: the window that runs now, drawn by UsageBars.tsx, and all their accounts and limits on a press. Where no plan has such a window it is only an icon, and until something is known there is nothing. */
export function UsageButton({ workspaceId }: { workspaceId: string }) {
  const [open, setOpen] = useState(false);
  const now = useMinute();
  useEffect(() => watchPlans(workspaceId), [workspaceId]);
  const plans = useLeft(workspaceId, now);
  const several = plans.some(({ account }) => account !== null);
  // Which of them the workspace runs on.
  useEffect(() => (several ? watchProviders() : undefined), [several]);
  const accounts = useProviders((state) => state.accounts);
  if (plans.length === 0) return null;
  const shown = glanceOf(plansInUse(plans, accounts, workspaceId));
  const said = shown.map(glanceSaid);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={["Usage", ...said].join(". ")}
        data-tip={said.join("\n") || "Usage"}
        className="no-drag relative mr-auto min-h-8 min-w-8 flex-none no-mouse:after:absolute no-mouse:after:-inset-1.5 rounded-r2 text-quiet transition-colors duration-120 hover:bg-on hover:text-t1 aria-expanded:bg-on aria-expanded:text-t1"
      >
        {shown.length > 0 ? <UsageBars shown={shown} /> : <Icon name="usage" className="mx-auto" />}
      </Popover.Trigger>
      <PopCard label="Usage" className="w-72">
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-2.5 [scrollbar-width:none]">
          {plans.map((plan) => (
            <PlanCard key={plan.key} plan={plan} name={nameOf(plan)} now={now} />
          ))}
        </div>
        <button
          type="button"
          className="flex h-8 flex-none items-center gap-2 rounded-r2 px-2.5 text-t1 outline-none hover:bg-on focus-visible:bg-on in-data-phone:h-11"
          onClick={() => {
            setOpen(false);
            openSettings("usage");
          }}
        >
          <Icon name="usage" className="flex-none text-t3" /> All usage
        </button>
      </PopCard>
    </Popover.Root>
  );
}
