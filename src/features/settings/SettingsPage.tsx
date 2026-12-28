import { Suspense, useEffect, useRef } from "react";
import { PageSoon } from "../../kit/PageSoon";
import { goInSettings, keysBeforeSettings, settingsOpen, stepOutOfSettings, useSettings } from "../../state/settings";
import { useEscape } from "../../state/subviews";
import { sectionOf } from "./sections";
import { SettingsBack } from "./SettingsSide";

// A window that opens on them has their code on its way before they are drawn.
if (settingsOpen()) void sectionOf(useSettings.getState().section).page.get().catch(() => {});

/** The open section, over the window's middle and its right side, which stay under it as they were. `alone`: the sidebar is out of sight, and the way back with it. */
export function SettingsPage({ alone }: { alone: boolean }) {
  const { page, name } = sectionOf(useSettings((state) => state.section));
  const sheet = useRef<HTMLElement>(null);
  useEscape(
    () => true,
    () => (useSettings.getState().inside === null ? stepOutOfSettings() : goInSettings(null)),
  );
  useEffect(() => {
    // Under it nothing takes the keys. A field of its own that took them already keeps them.
    if (!sheet.current!.contains(document.activeElement)) sheet.current!.focus({ preventScroll: true });
    // Once what is under it can have them again.
    return () => void requestAnimationFrame(() => settingsOpen() || (document.activeElement === document.body && keysBeforeSettings()?.focus({ preventScroll: true })));
  }, []);
  return (
    <main ref={sheet} aria-label="Settings" tabIndex={-1} className="win-settings [--page-column:864px]">
      <div className="win-strip">{alone && <SettingsBack className="-ml-1.5" />}</div>
      <Suspense fallback={<PageSoon title={name} />}>
        <page.Part />
      </Suspense>
    </main>
  );
}
