import { Menu } from "@base-ui/react/menu";
import { cloneElement, type ReactElement } from "react";
import { MenuItem, MenuPopup } from "../../../kit/Menu";
import { useProviders, type SignInWay } from "../../../state/providerAccounts";

type SignInButtonProps = { provider: string; button: ReactElement<{ onClick?: () => void }> };

/** Signs in to a provider, from a button. It asks how where there is more than one way. */
export function SignInButton({ provider, button }: SignInButtonProps) {
  const ways = useProviders((state) => state.ways)!;
  const start = (way: SignInWay) => ways.signIn({ provider }, way);
  const each = ways.waysOf(provider);
  if (each.length === 0) return null;
  if (each.length === 1) return cloneElement(button, { onClick: () => start(each[0]!) });
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger render={button} />
      <MenuPopup align="end">
        {each.includes("browser") && (
          <MenuItem icon="web" onClick={() => start("browser")}>
            In your browser
          </MenuItem>
        )}
        {each.includes("key") && (
          <MenuItem icon="key" onClick={() => start("key")}>
            With an API key
          </MenuItem>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
