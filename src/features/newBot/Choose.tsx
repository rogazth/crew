import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { Icon } from "../../kit/Icon";
import { MenuPopup } from "../../kit/Menu";
import { FIELD, FIELD_MORE } from "../../kit/popup";

/** One of a few, in a field that opens them. */
export function Choose({ label, now, title, picture, disabled, children }: { label: string; now: string; title: string | undefined; picture: ReactNode; disabled: boolean; children: ReactNode }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger disabled={disabled} aria-label={`${label}: ${now}`} title={title} className={`${FIELD} w-full`}>
        <span className="flex-none text-quiet">{picture}</span>
        <span className="min-w-0 flex-1 truncate">{now}</span>
        <Icon name="chevron-down" size={14} className={FIELD_MORE} />
      </Menu.Trigger>
      <MenuPopup className="min-w-(--anchor-width)">{children}</MenuPopup>
    </Menu.Root>
  );
}
