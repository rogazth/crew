import path from "node:path";
import type { Page } from "playwright-core";
import type { Crew } from "./harness.ts";

const SHOTS = process.env.E2E_SHOTS;

/** Hidden, as the specs run, a window draws once a second at most: what opens and closes with a transition takes seconds. */
export const drawn = (crew: Crew) => crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive());

/** With E2E_SHOTS=<dir>, how it looks: wide and narrow, light and dark. */
export async function picturesOf(crew: Crew, name: string) {
  if (!SHOTS) return;
  const size = () => crew.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getContentSize());
  await drawn(crew);
  const [width, height] = (await size()) as [number, number];
  for (const [kind, wide] of [["ancha", width], ["estrecha", 620]] as const) {
    await crew.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [wide, height]);
    for (const [ink, colorScheme] of [["claro", "light"], ["oscuro", "dark"]] as const) {
      await crew.window.emulateMedia({ colorScheme });
      await crew.window.waitForTimeout(350);
      await crew.window.screenshot({ path: path.join(SHOTS, `${name}-${kind}-${ink}.png`) });
    }
  }
  await crew.window.emulateMedia({ colorScheme: "light" });
  await crew.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await crew.window.waitForTimeout(300);
}

/** With E2E_SHOTS=<dir>, how what is open looks as it stands: a menu closes when its window changes size. */
export async function shotOf(page: Page, name: string) {
  if (!SHOTS) return;
  for (const [ink, colorScheme] of [["oscuro", "dark"], ["claro", "light"]] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${ink}.png`) });
  }
}
