import { useEffect } from "react";
import { Heading } from "../../kit/Heading";
import { Icon } from "../../kit/Icon";
import { PageHead } from "../../kit/Page";
import { Row } from "../../kit/Row";
import { useMedia } from "../../kit/useMedia";
import { endPeek } from "../../state/frame";
import { matches, PHONE } from "../../lib/media";
import { goInSettings, stepOutOfSettings, useSettings } from "../../state/settings";
import { sectionGroups, sectionOf } from "./sections";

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

/** What the sidebar has while Settings are open: the way back, and their sections. On a phone they are a page as any other. */
export function SettingsSide() {
  const at = useSettings((state) => sectionOf(state.section).id);
  const phone = useMedia(PHONE);
  const groups = sectionGroups(phone);
  useEffect(() => {
    // On its network each would be waited for.
    if (phone) for (const { sections } of sectionGroups(phone)) for (const { page } of sections) void page.get().catch(() => {});
  }, [phone]);
  const all = (
    <>
      {phone ? (
        <div className="phone-top">
          <PageHead title="Settings" />
        </div>
      ) : (
        <>
          <div className="win-head" />
          {/* A label brings its own room. */}
          <SettingsBack className={`self-start ${groups.length > 1 ? "" : "mb-3"}`} />
        </>
      )}
      <nav aria-label="Settings">
        {groups.map(({ group, sections }) => (
          <section key={group} {...(groups.length > 1 && { "aria-label": group })}>
            {/* One alone has nothing to be told from. */}
            {groups.length > 1 && <Heading>{group}</Heading>}
            {sections.map(({ id, name, icon }) => (
              <Row
                key={id}
                lead={<Icon name={icon} {...(phone && { size: 24 })} />}
                name={name}
                current={!phone && id === at}
                // On the one that is open, it goes back to where that starts.
                onClick={() => {
                  if (id === at) goInSettings(null);
                  else useSettings.setState({ section: id, inside: null, from: null, errand: null });
                  // On a phone they are a page of their own, and the section is the next.
                  if (matches(PHONE)) endPeek();
                }}
              />
            ))}
          </section>
        ))}
      </nav>
    </>
  );
  // On a phone its rows are those of the list (shell/phone/phone.css).
  return phone ? <div className="phone-menu">{all}</div> : all;
}
