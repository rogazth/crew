import { Mark } from "../../kit/Mark";
import { providerName } from "../../lib/models";
import { useLeft } from "../../state/plans";
import { LeftSaid, LimitBar } from "../usage/LimitUse";
import { Rows } from "./Card";

/** How much is left of each provider's plan, by the limit that is nearest, and when that one starts over. */
export function Usage({ workspaceId, now }: { workspaceId: string; now: number }) {
  return (
    <Rows label="Usage">
      {useLeft(workspaceId, now).map(({ key, provider, account, left, nearest }) => (
        <div key={key} role="listitem" className="flex flex-none flex-col gap-1.5 px-2 pt-1 pb-2">
          <span className="flex min-w-0 items-start gap-2.5 leading-5">
            <span className="grid h-5 flex-none place-items-center">
              <Mark provider={provider} />
            </span>
            {/* In a narrow card what is left goes under the name, which is not cut for it. */}
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5">
              <span title={account ?? undefined} className="max-w-full flex-auto truncate text-t1">
                {account ?? providerName(provider)}
              </span>
              <LeftSaid left={left} />
            </span>
          </span>
          <LimitBar name={account ?? providerName(provider)} provider={provider} limit={nearest} now={now} />
        </div>
      ))}
    </Rows>
  );
}
