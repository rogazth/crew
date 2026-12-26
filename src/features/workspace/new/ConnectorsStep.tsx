import { Note } from "../../../kit/Note";
import { Switch } from "../../../kit/Switch";
import { Waiting } from "../../../kit/Waiting";
import { ConnectorLogo } from "../ConnectorLogo";
import { givenByDefault } from "../../../lib/connectors";
import type { Accounts } from "../../../state/connectors";
import { turnAccount, useDraft } from "./draft";
import { Question } from "./Question";

/** Which of the accounts signed in it can use. */
export function ConnectorsStep({ accounts }: { /** Nothing until they are read. */ accounts: Accounts | undefined }) {
  const turned = useDraft((state) => state.accounts);
  const locked = useDraft((state) => state.stage !== "draft");
  return (
    <Question words="What can it use?">
      {!accounts && <Waiting />}
      {accounts?.problem && <Note>{accounts.problem}</Note>}
      {accounts && !accounts.problem && accounts.list.length === 0 && <p role="status" className="text-center text-t2">Nothing connected yet</p>}
      <div role="group" aria-label="Connectors" data-fade className="-mx-1 grid min-h-0 auto-rows-max grid-cols-2 gap-2.5 overflow-y-auto px-1 py-1 [scrollbar-width:none]">
        {accounts?.list.map((account) => {
          const on = turned[account.id] ?? givenByDefault(account);
          return (
            <label key={account.id} className="flex h-14 min-w-0 items-center gap-3 rounded-r3 bg-card px-3 shadow-lift transition-colors duration-120 hover:bg-lit">
              <ConnectorLogo name={account.connector} logo={account.logo} size={20} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium text-t1">{account.connector}</span>
                <span className="truncate text-small text-t3">{account.who}</span>
              </span>
              <Switch label={`${account.connector}, ${account.who}`} on={on} disabled={locked} onChange={(next) => turnAccount(account.id, next)} />
            </label>
          );
        })}
      </div>
    </Question>
  );
}
