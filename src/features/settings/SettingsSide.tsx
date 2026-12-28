import { Icon } from "../../kit/Icon";
import { Row } from "../../kit/Row";
import { goInSettings, stepOutOfSettings, useSettings } from "../../state/settings";
import { sectionOf, sections } from "./sections";

/** The way out of Settings: back to exactly where the person was. */
export function SettingsBack({ className = "" }: { className?: string }) {
  return (
    <button type="button" aria-label="Back from Settings" className={`no-drag group flex h-7 items-center gap-2 rounded-r2 px-1.5 text-head font-medium text-t1 transition-colors duration-120 hover:bg-hover ${className}`} onClick={stepOutOfSettings}>
      <span className="grid w-4 flex-none place-items-center text-quiet group-hover:text-t1">
        <Icon name="back" />
      </span>
      Settings
    </button>
  );
}

/** What the sidebar has while Settings are open: the way back, and their sections. */
export function SettingsSide() {
  const at = useSettings((state) => sectionOf(state.section).id);
  return (
    <>
      <div className="win-head" />
      <SettingsBack className="mb-3 self-start" />
      <nav aria-label="Settings">
        {sections().map(({ id, name, icon }) => (
          <Row
            key={id}
            lead={<Icon name={icon} />}
            name={name}
            current={id === at}
            // On the one that is open, it goes back to where that starts.
            onClick={() => (id === at ? goInSettings(null) : useSettings.setState({ section: id, inside: null, from: null, errand: null }))}
          />
        ))}
      </nav>
    </>
  );
}
