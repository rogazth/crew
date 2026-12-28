import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import { useRef, useState } from "react";
import { GroupButton } from "../../../kit/ButtonGroup";
import { MenuItem, MenuPopup } from "../../../kit/Menu";
import { More } from "../../../kit/More";
import { PopCard } from "../../../kit/PopCard";
import { flowKeyOf, useProviders, type ProviderAccount } from "../../../state/providerAccounts";
import { goInSettings } from "../../../state/settings";
import { showToast } from "../../../state/toasts";
import { useWorkspaces } from "../../../state/workspaces";
import { Pick } from "../connectors/WorkspacePicks";
import { whoOf } from "./words";

/** The ⋯ of an account. */
export function AccountMore({ account, several }: { account: ProviderAccount; /** Its provider has others, and a workspace can run on one of them. */ several: boolean }) {
  const { id, provider, way, out, isDefault, signsOut } = account;
  const ways = useProviders((state) => state.ways)!;
  const goes = useProviders((state) => flowKeyOf({ provider, accountId: id }) in state.flows);
  const spot = useRef<HTMLSpanElement>(null);
  const [picks, setPicks] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const who = whoOf(account);
  const makeDefault = async () => {
    const said = await ways.makeDefault(account);
    if (said) showToast({ title: "The default did not change", text: said, failed: true, about: "default-account" });
  };
  const lines = (
    <>
      {several && !isDefault && !out && (
        <MenuItem icon="star" onClick={() => void makeDefault()}>
          Make default
        </MenuItem>
      )}
      {!out && (
        <MenuItem icon="restart" disabled={goes} onClick={() => ways.signIn({ provider, accountId: id }, way)}>
          Sign in again
        </MenuItem>
      )}
      {/* The rest run on the default one. */}
      {several && !isDefault && (
        <MenuItem icon="folder" onClick={() => setPicks(true)}>
          Workspaces
        </MenuItem>
      )}
      <MenuItem icon="server" onClick={() => goInSettings(provider)}>
        Machines
      </MenuItem>
    </>
  );
  return (
    <span ref={spot} className="flex flex-none text-quiet">
      {signsOut ? (
        <More of={who} verb="Sign out" fact="It is signed out on every machine." problem={problem ?? undefined} onRemove={async () => setProblem(await ways.signOut(account))}>
          {lines}
        </More>
      ) : (
        <Menu.Root modal={false}>
          <Menu.Trigger render={<GroupButton icon="more" label={`More for ${who}`} data-tip="More" />} />
          <MenuPopup align="end">{lines}</MenuPopup>
        </Menu.Root>
      )}
      <Popover.Root open={picks} onOpenChange={setPicks}>
        <PopCard label={`Workspaces of ${who}`} anchor={spot} align="end" className="w-60">
          <WorkspacesOf account={account} />
        </PopCard>
      </Popover.Root>
    </span>
  );
}

/** The workspaces whose agents use it in the place of the default one. */
function WorkspacesOf({ account }: { account: ProviderAccount }) {
  const list = useWorkspaces((state) => state.list);
  const ways = useProviders((state) => state.ways)!;
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <span className="px-2.5 pt-1.5 pb-1 text-label font-medium text-t3">Workspaces</span>
      <div data-fade className="flex max-h-56 flex-col overflow-y-auto [scrollbar-width:none]">
        {list.map(({ id, name }) => {
          const on = account.workspaces.includes(id);
          return <Pick key={id} name={name} on={on} onPick={async () => setProblem(await ways.setWorkspace(account, id, !on))} />;
        })}
      </div>
      {problem && (
        <span role="alert" className="px-2.5 py-1.5 text-label text-bad">
          {problem}
        </span>
      )}
    </>
  );
}
