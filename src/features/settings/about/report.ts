import type { AppInfo } from "../../../lib/appInfo";
import { REPO_URL } from "../../../lib/releases";

type Build = { version: string | null; app: AppInfo | null };

const shortCommit = (commit: string) => commit.slice(0, 8);

/** The build in a few words, for its row. */
export const buildLine = ({ commit, os, arch }: AppInfo): string => [commit !== "unknown" && shortCommit(commit), `${os} ${arch}`].filter(Boolean).join(", ");

/** All of it, to paste where a problem is told. Of the build and the system only: no name, path or project of the person's. */
export function buildText({ version, app }: Build): string {
  if (!app) return version ? `Version ${version}` : "";
  return [
    `Version ${app.version}${app.release ? "" : " (local build)"}`,
    app.commit !== "unknown" && `Commit ${app.commit}`,
    `Electron ${app.electron}`,
    `Chromium ${app.chrome}`,
    `Node ${app.node}`,
    app.crewd && `Background service ${app.crewd}`,
    `${app.os} ${app.arch}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** A new issue with its parts laid out and the build in it, for the person to look over before it is sent. */
export function reportUrl(build: Build): string {
  const body = ["**What happened**", "", "", "**What you expected**", "", "", "**Build**", "", buildText(build)].join("\n");
  return `${REPO_URL}/issues/new?body=${encodeURIComponent(body)}`;
}
