import type { Account } from "../../../lib/connectors";

/** An account's app, and whose it is, where that has to be said. */
export const AppName = ({ account: { connector, who }, whose }: { account: Pick<Account, "connector" | "who">; whose: boolean }) => (
  <span className="min-w-0 flex-1 truncate">
    {connector}
    {whose && <span className="pl-2 text-t3">{who}</span>}
  </span>
);
