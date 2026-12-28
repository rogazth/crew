import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { Icon } from "../../../kit/Icon";
import type { Account } from "../../../lib/connectors";
import { AppName } from "./AppName";
import { AppPicture } from "./AppPicture";
import { APP_LINE, APP_PART, logoOf, stayBeside } from "./apps";

type OwnAppProps = {
  account: Account;
  /** There is another of the same app. */
  twice: boolean;
  /** It can't be used as it is. */
  off?: boolean;
  /** Its X, when it is not to take the app out. */
  x?: { label: string; onPress: () => void };
  /** What is beside is open: the keys stay there. */
  beside: boolean;
  className?: string;
  onRemove: () => void;
  onAnimationEnd?: () => void;
  ref?: ((line: HTMLElement | null) => void) | undefined;
  children?: ReactNode;
};

/** An app of the workspace. Only what is at its end is pressed. */
export function OwnApp({ account, twice, off = false, x, beside, className, onRemove, children, ...rest }: OwnAppProps) {
  const { connector, who } = account;
  return (
    <div title={who} data-app={account.id} className={`${APP_LINE} pr-1.5! ${className ?? ""}`} {...rest}>
      <span className={off ? "opacity-60" : "contents"}>
        <AppPicture name={connector} image={logoOf(account)} />
      </span>
      <AppName account={account} twice={twice} />
      {children}
      <Menu.Item
        closeOnClick={false}
        data-x
        label={connector}
        aria-label={x?.label ?? `Remove ${connector}${twice ? `, ${who}` : ""}`}
        className={`${APP_PART} size-6 text-t3 hover:bg-on hover:text-t1 data-highlighted:bg-on data-highlighted:text-t1`}
        {...stayBeside(beside, x?.onPress ?? onRemove)}
      >
        <Icon name="x" size={14} />
      </Menu.Item>
    </div>
  );
}
