import type { DownloadInfo } from "./bridge";

const KEPT = 50;

export function isRunning(info: Pick<DownloadInfo, "state">): boolean {
  return info.state === "progressing" || info.state === "paused";
}

/** The list with a download as it is now, in its place or first. Past what is kept the oldest finished one goes, never one that runs. */
export function upserted(list: readonly DownloadInfo[], info: DownloadInfo, kept = KEPT): readonly DownloadInfo[] {
  if (list.some(({ id }) => id === info.id)) return list.map((item) => (item.id === info.id ? info : item));
  const next = [info, ...list];
  while (next.length > kept) {
    const drop = next.findLastIndex((item) => !isRunning(item));
    if (drop < 0) break;
    next.splice(drop, 1);
  }
  return next;
}

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** 1,536 → "1.5 KB": one decimal under 10 of a unit, none above, like Finder. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

/** How far along, 0 to 1, or null when the server never said how big it is. */
export function progressOf(info: Pick<DownloadInfo, "received" | "total">): number | null {
  if (info.total <= 0) return null;
  return Math.min(1, Math.max(0, info.received / info.total));
}

/** The line under a download's name. */
export function downloadStatus(info: DownloadInfo): string {
  const size = (bytes: number) => formatBytes(bytes);
  const sofar = info.total > 0 ? `${size(info.received)} of ${size(info.total)}` : size(info.received);
  switch (info.state) {
    case "progressing":
      return sofar;
    case "paused":
      return `Paused, ${sofar}`;
    case "held":
      return "Runs when opened. Keep it?";
    case "completed":
      return size(info.total > 0 ? info.total : info.received);
    case "cancelled":
      return "Cancelled";
    case "interrupted":
      return "Failed";
  }
}

/** The running downloads' combined progress, for the toolbar's ring; null when none knows its size. */
export function overallProgress(list: readonly DownloadInfo[]): number | null {
  const running = list.filter(isRunning);
  if (running.length === 0 || running.some((info) => info.total <= 0)) return null;
  const total = running.reduce((sum, info) => sum + info.total, 0);
  const received = running.reduce((sum, info) => sum + Math.min(info.received, info.total), 0);
  return total > 0 ? received / total : null;
}
