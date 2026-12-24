import { type ReactElement, useState } from "react";
import { languages, user, workspace } from "./content";
import { icons } from "./icons";
import { FlagMark } from "./marks";
import { Menu, MenuChoices, menuIcon, MenuItem, MenuSeparator, Submenu } from "./Menu";
import { setCurrent, setTheme, type Theme, useShell } from "./store";

/** The menus of the shell. Each one takes its button as the only child. */

export function WorkspaceMenu({ children }: { children: ReactElement }) {
  const [current, setCurrentWorkspace] = useState(workspace.name);
  return (
    <Menu trigger={children}>
      <MenuItem icon={icons.invite} label="Invite people" />
      <MenuSeparator />
      <MenuItem icon={icons.settings} label="Workspace settings" />
      <MenuItem icon={icons.chart} label="Analytics" />
      <MenuItem icon={icons.card} label="Billing" />
      <MenuItem icon={icons.usage} label="Usage & limits" />
      <MenuItem icon={icons.members} label="Members" />
      <MenuSeparator />
      <Submenu icon={icons.info} label="Learn more">
        <MenuItem icon={icons.book} label="Documentation" />
        <MenuItem icon={icons.clock} label="Changelog" />
        <MenuItem icon={icons.help} label="Help & feedback" />
      </Submenu>
      <MenuSeparator />
      <Submenu icon={icons.swap} label="Switch workspace">
        <MenuChoices
          value={current}
          onChange={setCurrentWorkspace}
          options={[
            { value: workspace.name, label: workspace.name, description: workspace.plan },
            { value: "Personal", label: "Personal", description: "Free" },
          ]}
        />
        <MenuSeparator />
        <MenuItem icon={icons.plus} label="Create workspace" />
      </Submenu>
    </Menu>
  );
}

const themes: { value: Theme; label: string; icon: ReactElement }[] = [
  { value: "system", label: "System", icon: menuIcon(icons.monitor) },
  { value: "light", label: "Light", icon: menuIcon(icons.sun) },
  { value: "dark", label: "Dark", icon: menuIcon(icons.moon) },
];

export function UserMenu({ children }: { children: ReactElement }) {
  const theme = useShell((s) => s.theme);
  const [language, setLanguage] = useState("English");
  return (
    <Menu
      trigger={children}
      side="top"
      width={320}
      header={
        <div className="account">
          <span className="initials">{user.initials}</span>
          <span>
            <b>{user.name}</b>
            <small>{user.email}</small>
          </span>
        </div>
      }
    >
      <Submenu icon={icons.languages} label="Language">
        <MenuChoices value={language} onChange={setLanguage} options={languages.map(({ label, flag }) => ({ value: label, label, icon: <FlagMark of={flag} /> }))} />
      </Submenu>
      <Submenu icon={icons.palette} label="Appearance">
        <MenuChoices value={theme} onChange={setTheme} options={themes} />
      </Submenu>
      <MenuItem icon={icons.plug} label="Integrations" onSelect={() => setCurrent("Integrations")} />
      <MenuItem icon={icons.settings} label="Settings" />
      <MenuSeparator />
      <MenuItem icon={icons.download} label="Download apps" />
      <MenuSeparator />
      <MenuItem icon={icons.clock} label="Changelog" />
      <Submenu icon={icons.info} label="Learn more">
        <MenuItem icon={icons.book} label="Documentation" />
        <MenuItem icon={icons.help} label="Help & feedback" />
      </Submenu>
      <MenuSeparator />
      <MenuItem icon={icons.logOut} label="Log out" />
    </Menu>
  );
}

/** The original draws these two buttons but opens nothing: the items below are ours. */

export function ToolMenu({ keys, onOpenTab, children }: { keys: string; onOpenTab: () => void; children: ReactElement }) {
  return (
    <Menu trigger={children} align="end" width={200}>
      <MenuItem icon={icons.plus} label="Open in a new tab" onSelect={onOpenTab} />
      <MenuItem icon={icons.copy} label="Copy shortcut" onSelect={() => void navigator.clipboard.writeText(keys).catch(() => {})} />
      <MenuSeparator />
      <MenuItem icon={icons.settings} label="Tool settings" />
    </Menu>
  );
}

export function ChatMenu({ align = "start", children }: { align?: "start" | "end"; children: ReactElement }) {
  return (
    <Menu trigger={children} align={align} width={200}>
      <MenuItem icon={icons.pencil} label="Rename" />
      <MenuItem icon={icons.pin} label="Pin" />
      <MenuItem icon={icons.share} label="Share" />
      <MenuSeparator />
      <MenuItem icon={icons.trash} label="Delete" />
    </Menu>
  );
}
