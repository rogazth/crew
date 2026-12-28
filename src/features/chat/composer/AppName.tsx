import type { Account } from "../../../lib/connectors";

/** What an account is called while its service does not say whose it is. */
const NOBODY = /^Account \d+$/;

/** An account's app, and whose it is. With no room it is the last that is cut. `twice`: there is another of the same app. */
export const AppName = ({ account: { connector, who }, twice }: { account: Pick<Account, "connector" | "who">; twice: boolean }) => (
  <span className="flex min-w-0 flex-1">
    <span className="max-w-[70%] flex-none truncate">{connector}</span>
    {(twice || !NOBODY.test(who)) && (
      <span className="flex min-w-0 pl-1 text-t3">
        (<span className="truncate">{who}</span>)
      </span>
    )}
  </span>
);
