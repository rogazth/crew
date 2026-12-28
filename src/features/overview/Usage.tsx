import { Mark } from "../../kit/Mark";
import { providerName } from "../../lib/models";
import { useLeft } from "../../state/plans";
import { LeftSaid, PaceBar } from "../usage/LimitLeft";
import { Rows } from "./Card";

/** How much is left of each provider's plan, by the limit that is nearest, and when that one starts over. */
export function Usage({ workspaceId, now }: { workspaceId: string; now: number }) {
  return (
    <Rows label="Usage">
      {useLeft(workspaceId, now).map(({ key, provider, account, left, nearest }) => (
        <div key={key} role="listitem" className="flex flex-none flex-col gap-1.5 px-2 pt-1 pb-2">
          <span className="flex min-w-0 items-center gap-2.5 leading-5">
            <Mark provider={provider} />
            <span title={account ?? undefined} className="min-w-0 flex-1 truncate text-t1">
              {account ?? providerName(provider)}
            </span>
            <LeftSaid left={left} />
          </span>
          <PaceBar name={account ?? providerName(provider)} provider={provider} limit={nearest} now={now} />
        </div>
      ))}
    </Rows>
  );
}
