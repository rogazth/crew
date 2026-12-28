import { Card } from "../../../kit/Card";
import { ConnectorLogo } from "../../../kit/ConnectorLogo";
import { Note } from "../../../kit/Note";
import { Switch } from "../../../kit/Switch";
import { Waiting } from "../../../kit/Waiting";
import { givenByDefault } from "../../../lib/connectors";
import type { Accounts } from "../../../state/connectors";
import { turnAccount, useDraft } from "./draft";
import { Question } from "./Question";

/** Which of the accounts signed in it can use. */
export function ConnectorsStep({ words, accounts }: { words: string; /** Nothing until they are read. */ accounts: Accounts | undefined }) {
  const turned = useDraft((state) => state.accounts);
  const locked = useDraft((state) => state.stage !== "draft");
  return (
    <Question words={words}>
      {!accounts && <Waiting />}
      {accounts?.problem && <Note>{accounts.problem}</Note>}
      {accounts && !accounts.problem && accounts.list.length === 0 && <p role="status">Nothing connected yet</p>}
      <Card role="group" aria-label="Connectors">
        {accounts?.list.map((account) => (
          <label key={account.id} className="group/row flex h-14 min-w-0 items-center gap-3 rounded-r2 px-2.5 transition-colors duration-120 not-has-data-disabled:hover:bg-lit">
            <ConnectorLogo name={account.connector} logo={account.logo} />
            <span className="flex min-w-0 flex-1 items-center gap-3 self-stretch shadow-[0_-1px_var(--line)] group-first/row:shadow-none group-hover/row:shadow-none [.group\/row:hover+.group\/row>&]:shadow-none">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium text-t1">{account.connector}</span>
                <span className="truncate text-small text-t3">{account.who}</span>
              </span>
              <Switch label={`${account.connector}, ${account.who}`} on={turned[account.id] ?? givenByDefault(account)} disabled={locked} onChange={(next) => turnAccount(account.id, next)} />
            </span>
          </label>
        ))}
      </Card>
    </Question>
  );
}
