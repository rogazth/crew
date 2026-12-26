import { create } from "zustand";
import type { DownloadInfo } from "../lib/browser/bridge";
import { isRunning, upserted } from "../lib/browser/downloads";

/** This window's downloads, the last one first, as main says each. The files are on disk: the list goes with the window. */
export const useDownloads = create<{ list: readonly DownloadInfo[] }>()(() => ({ list: [] }));

export const hearDownload = (info: DownloadInfo) => useDownloads.setState(({ list }) => ({ list: upserted(list, info) }));
export const forgetDownload = (id: string) => useDownloads.setState(({ list }) => ({ list: list.filter((item) => item.id !== id) }));
export const forgetFinished = () => useDownloads.setState(({ list }) => ({ list: list.filter((info) => isRunning(info) || info.state === "held") }));
