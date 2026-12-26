import { Popover } from "@base-ui/react/popover";
import { useEffect, useState } from "react";
import { Icon } from "../../../kit/Icon";
import { Chip } from "../../../kit/Chip";
import { Logo } from "../../../kit/Logo";
import { ITEM } from "../../../kit/popup";
import { envOfSession } from "../../../lib/client/registry";
import type { Account } from "../../../lib/connectors";
import { crewHost } from "../../../lib/host";
import { iconSrc } from "../../../lib/icons";
import { keepConnectors, keeperOf, readConnectors, useConnectors } from "../../../state/connectors";
import { sayProblem } from "../../../state/composer";
import { turnAccount } from "../../../state/composerConnectors";
import { toField } from "../../../state/fieldFocus";
import { useSessions } from "../../../state/sessions";
import { openSettings } from "../../../state/settings";
import { TrayMenu } from "./TrayMenu";

/** How many logos the tray shows. */
const SHOWN = 4;
const NONE: Account[] = [];

const logoOf = ({ logo }: Account) => logo && iconSrc(logo, crewHost() !== undefined);

/** The accounts the chat's workspace can use. Each is turned on or off for the whole of it. With none, the way to connect one. */
export function ConnectorsChip({ sessionId }: { sessionId: string }) {
  const env = envOfSession(sessionId);
  const workspaceId = useSessions((state) => state.rows[sessionId]?.workspaceId ?? "");
  const accounts = useConnectors((state) => state[keeperOf(env)]?.list) ?? NONE;
  const read = useConnectors((state) => state[keeperOf(env)] !== undefined);
  // What was asked for, until it is done.
  const [wanted, setWanted] = useState<Record<string, boolean>>({});
  useEffect(() => keepConnectors(env), [env]);
  const manage = () => {
    // Back from there, the keys are in the field, where the person was writing.
    toField(sessionId);
    openSettings("connectors", env);
  };
  if (accounts.length === 0)
    return (
      read && (
        <Chip picture={<Icon name="connectors" size={14} />} className="flex-initial" onClick={manage}>
          <span className="truncate">Connectors</span>
        </Chip>
      )
    );

  const isOn = ({ id, workspaces }: Account) => wanted[id] ?? (workspaces === null || workspaces.includes(workspaceId));
  const turn = async (account: Account) => {
    const next = !isOn(account);
    setWanted((held) => ({ ...held, [account.id]: next }));
    try {
      await turnAccount(env, workspaceId, account.id, next);
    } catch (failure) {
      sayProblem(sessionId, failure);
    }
    setWanted((held) => {
      const left = { ...held };
      delete left[account.id];
      return left;
    });
  };
  const on = accounts.filter(isOn);
  return (
    <TrayMenu
      label="Connectors"
      align="end"
      onOpen={() => void readConnectors(env)}
      picture={on.length > 0 ? on.slice(0, SHOWN).map((account) => <Logo key={account.id} name={account.connector} image={logoOf(account)} size={14} />) : <Icon name="connectors" size={14} />}
    >
      <div className="flex max-h-56 flex-col overflow-y-auto [scrollbar-width:none]">
        {accounts.map((account) => (
          <button key={account.id} type="button" role="switch" aria-checked={isOn(account)} title={account.who} className={`${ITEM} transition-colors duration-120 hover:bg-hover`} onClick={() => void turn(account)}>
            <span className="grid w-5 flex-none place-items-center">
              <Logo name={account.connector} image={logoOf(account)} size={15} />
            </span>
            <span className="min-w-0 flex-1 truncate text-left">
              {account.connector}
              {accounts.some((other) => other !== account && other.connector === account.connector) && <span className="pl-2 text-t3">{account.who}</span>}
            </span>
            <span className="w-4 flex-none">{isOn(account) && <Icon name="check" size={15} />}</span>
          </button>
        ))}
      </div>
      <span aria-hidden className="mx-2 my-1 h-px flex-none bg-line" />
      <Popover.Close className={`${ITEM} transition-colors duration-120 hover:bg-hover`} onClick={manage}>
        <span className="grid w-5 flex-none place-items-center text-t3">
          <Icon name="connectors" size={15} />
        </span>
        <span className="min-w-0 flex-1 truncate text-left">Manage connectors</span>
      </Popover.Close>
    </TrayMenu>
  );
}
