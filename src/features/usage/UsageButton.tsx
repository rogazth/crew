import { Popover } from "@base-ui/react/popover";
import { useEffect, useState } from "react";
import { Icon } from "../../kit/Icon";
import { PopCard } from "../../kit/PopCard";
import { Mark } from "../../kit/Mark";
import { providerName } from "../../lib/models";
import { glanceOf, glanceSaid, inkOf, plansInUse, pointsOf, type Left } from "../../lib/plans";
import { useLeft, watchPlans } from "../../state/plans";
import { watchPopoverFresh } from "../../state/usageRefresh";
import { useProviders, watchProviders } from "../../state/providerAccounts";
import { openSettings } from "../../state/settings";
import { useMinute } from "../routines/useMinute";
import { PlanCard } from "./PlanCard";
import { UsageRings } from "./UsageRings";

const nameOf = ({ account, provider }: Left) => account ?? providerName(provider);

/** Of more providers, the first ones: the rest are in the card and in its name. */
const MOST_RINGS = 3;
const LOOK = {
  rings: "no-drag relative mr-auto grid size-9 flex-none place-items-center rounded-r2 transition-colors duration-120 hover:bg-on aria-expanded:bg-on no-mouse:after:absolute no-mouse:after:-inset-1",
  pill: "phone-usage flex items-center gap-3.5 rounded-full bg-pop pr-4 pl-1.5 font-medium whitespace-nowrap text-t1 tabular-nums shadow-float",
};

/**
 * What is left of the providers' plans: the window that runs now as rings (UsageRings.tsx), and all their accounts and limits on a press. Until something is
 * known there is nothing. As a `pill`, over a phone's list, whose each ring is and how much of it is left are beside them: elsewhere a tip says it.
 */
export function UsageButton({ workspaceId, look }: { workspaceId: string; look: keyof typeof LOOK }) {
  const [open, setOpen] = useState(false);
  const now = useMinute();
  useEffect(() => watchPlans(workspaceId), [workspaceId]);
  useEffect(() => (open ? watchPopoverFresh(workspaceId) : undefined), [open, workspaceId]);
  const plans = useLeft(workspaceId, now);
  const several = plans.some(({ account }) => account !== null);
  // Which of them the workspace runs on.
  useEffect(() => (several ? watchProviders() : undefined), [several]);
  const accounts = useProviders((state) => state.accounts);
  if (plans.length === 0) return null;
  const shown = glanceOf(plansInUse(plans, accounts, workspaceId));
  const said = shown.map((one) => glanceSaid(one, now));
  const drawn = shown.slice(0, MOST_RINGS);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={["Usage", ...said].join(". ")}
        data-tip={said.join("\n")}
        className={LOOK[look]}
      >
        <UsageRings shown={drawn} size={look === "pill" ? 32 : 30} />
        {look === "pill" &&
          drawn.map(({ provider, limit }) => (
            <span key={provider} aria-hidden className="flex items-center gap-1.5">
              <Mark provider={provider} size={18} ink={inkOf(provider)} />
              {pointsOf(limit.left)}%
            </span>
          ))}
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
