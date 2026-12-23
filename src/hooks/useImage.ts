import { useEffect, useState } from "react";
import { imageSrc } from "../lib/attachments";
import { onConnected } from "../lib/client/registry";
import { hasGone, isGone } from "../lib/goneFile";

export type LoadedImage = {
  /** Its data URL, or `null` while loading, when it can't be read, or for no path at all. */
  src: string | null;
  /** The machine answered that the file isn't there anymore. */
  gone: boolean;
};

const NOTHING: LoadedImage = { src: null, gone: false };

/**
 * The image at `path` on the machine `env`. One that was out of reach is
 * asked again once it answers.
 */
export function useImage(path: string, env: string): LoadedImage {
  const [resolved, setResolved] = useState<({ path: string; env: string } & LoadedImage) | null>(null);
  useEffect(() => {
    if (!path) return;
    let settled = false;
    const load = () =>
      void imageSrc(path, env).then(
        (src) => {
          if (settled) return;
          settled = true;
          setResolved({ path, env, src, gone: false });
        },
        (error: unknown) => {
          if (!settled && isGone(error)) setResolved({ path, env, src: null, gone: true });
        },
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
  return resolved?.path === path && resolved.env === env ? resolved : NOTHING;
}

/** Whether the machine says the file or folder at `path` isn't there anymore; false until it answers. */
export function useFileGone(path: string, env: string): boolean {
  const [known, setKnown] = useState<{ path: string; env: string; gone: boolean } | null>(null);
  useEffect(() => {
    let stale = false;
    const ask = () =>
      void hasGone(path, env).then(
        (gone) => !stale && setKnown({ path, env, gone }),
        () => undefined,
      );
    ask();
    const off = onConnected((machine) => {
      if (machine === env) ask();
    });
    return () => {
      stale = true;
      off();
    };
  }, [env, path]);
  return known?.path === path && known.env === env && known.gone;
}
