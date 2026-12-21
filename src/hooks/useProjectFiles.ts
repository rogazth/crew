import { useEffect, useState } from "react";
import * as api from "../lib/api";
import { onConnected } from "../lib/client/registry";
import { fileKey, type FileKey } from "../lib/fileKey";
import type { ProjectFile } from "../lib/types";

const NONE: ProjectFile[] = [];

/**
 * Loaded once per workspace and matched in memory (see ARCHITECTURE.md, Files).
 * A machine that was out of reach is asked again once it answers.
 */
export function useProjectFiles(cwd: string | null, envId: string) {
  const [loaded, setLoaded] = useState<{ key: FileKey; files: ProjectFile[] } | null>(null);
  const key = cwd ? fileKey(envId, cwd) : null;

  useEffect(() => {
    if (!cwd) return;
    const key = fileKey(envId, cwd);
    let settled = false;
    const load = () =>
      void api.listProjectFiles(cwd, envId).then(
        (files) => {
          if (settled) return;
          settled = true;
          setLoaded({ key, files });
        },
        () => undefined,
      );
    load();
    const off = onConnected((machine) => {
      if (!settled && machine === envId) load();
    });
    return () => {
      settled = true;
      off();
    };
  }, [cwd, envId]);

  return loaded && loaded.key === key ? loaded.files : NONE;
}
