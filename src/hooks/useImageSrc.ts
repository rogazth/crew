import { useEffect, useState } from "react";
import { imageSrc } from "../lib/attachments";
import { onConnected } from "../lib/client/registry";

/**
 * Resolves to the image's data URL, or `null` while loading, when the file is
 * gone, or for no path at all. `env` is the machine it is on. One that was out
 * of reach is asked again once it answers.
 */
export function useImageSrc(path: string, env: string): string | null {
  const [resolved, setResolved] = useState<{ path: string; env: string; src: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let settled = false;
    const load = () =>
      void imageSrc(path, env).then(
        (src) => {
          if (settled) return;
          settled = true;
          setResolved({ path, env, src });
        },
        () => undefined,
      );
    load();
    const off = onConnected((machine) => {
      if (!settled && machine === env) load();
    });
    return () => {
      settled = true;
      off();
    };
  }, [env, path]);
  return resolved?.path === path && resolved.env === env ? resolved.src : null;
}
