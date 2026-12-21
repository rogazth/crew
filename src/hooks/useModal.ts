// A dialog's hold on the window under it (SettingsDialog.tsx, SectionDialog.tsx): no focus and no clicks reach what
// it covers while it is up, and the focus goes back where it was once it goes.
import { useEffect, type RefObject } from "react";

/**
 * Modal: the window under it takes no focus and no clicks while it is up, so Tab cannot leave it for
 * what it covers; once it goes, the focus goes back to what had it. Before the panel takes the focus.
 */
export function useModal(panel: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const app = document.querySelector<HTMLElement>("[data-app]");
    const made = app !== null && !app.inert;
    if (made) app.inert = true;
    return () => {
      if (made) app.inert = false;
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const el = panel.current;
    if (el && !el.contains(document.activeElement)) el.focus();
  }, [panel]);
}
