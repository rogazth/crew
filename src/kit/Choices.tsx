import { Menu } from "@base-ui/react/menu";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import type { IconName } from "./Icon";
import { MenuItem, MenuPopup } from "./Menu";

/** One thing that can be done, as data: whoever draws it counts them. */
export type Choice = { icon: IconName; label: string; onClick: () => void; disabled?: boolean };
/** What is not offered now is left in its place as false. */
export type Choices = readonly (Choice | false | null)[];

const offered = (choices: Choices): Choice[] => choices.filter((one) => one !== false && one !== null);

export const ChoiceItems = ({ choices }: { choices: Choices }) =>
  offered(choices).map(({ label, ...one }) => (
    <MenuItem key={label} {...one}>
      {label}
    </MenuItem>
  ));

type ChoiceMenuProps = {
  choices: Choices;
  /** What opens the menu. */
  trigger: ReactElement;
  /** What it says, when the trigger has its words apart from it. */
  children?: ReactNode;
  /** In the place of the menu when there is only one: the button that does it. */
  alone: (choice: Choice) => ReactNode;
  /** In its place when there is none. */
  none?: ReactNode;
  align?: ComponentProps<typeof MenuPopup>["align"];
  label?: string;
};

/** A menu of what can be done. A menu with a single option is not drawn. */
export function ChoiceMenu({ choices, trigger, children, alone, none = null, align = "end", label }: ChoiceMenuProps) {
  const [first, second] = offered(choices);
  if (!first) return none;
  if (!second) return alone(first);
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger render={trigger}>{children}</Menu.Trigger>
      <MenuPopup align={align} label={label}>
        <ChoiceItems choices={choices} />
      </MenuPopup>
    </Menu.Root>
  );
}
