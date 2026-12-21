import { useEffect, useState } from "react";
import * as api from "../lib/api";
import { fileKey, type FileKey } from "../lib/fileKey";
import type { ProjectFile } from "../lib/types";

const NONE: ProjectFile[] = [];

/** Loaded once per workspace and matched in memory — see ARCHITECTURE.md, Files. */
export function useProjectFiles(cwd: string | null, envId: string) {
  const [loaded, setLoaded] = useState<{ key: FileKey; files: ProjectFile[] } | null>(null);
  const key = cwd ? fileKey(envId, cwd) : null;

  useEffect(() => {
    if (!cwd) return;
    const key = fileKey(envId, cwd);
    let cancelled = false;
    api
      .listProjectFiles(cwd, envId)
      .then((files) => !cancelled && setLoaded({ key, files }))
      .catch(() => !cancelled && setLoaded({ key, files: NONE }));
    return () => {
      cancelled = true;
    };
  }, [cwd, envId]);

  return loaded && loaded.key === key ? loaded.files : NONE;
}
