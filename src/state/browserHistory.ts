import { client } from "../lib/client";
import type { HistoryEntry, HistoryList, PageSnapshot } from "../lib/protocol";
import { browserTab } from "./tabs";

/** Where the browser has been, and each tab's way back: the window's own crewd keeps them. None of it is worth an error on screen. */
const quiet = <T>(asked: Promise<T>): Promise<T | null> => asked.catch(() => null);

export const visit = (url: string, workspaceId: string) => quiet(client.request("browser_history_visit", { url, title: "", workspaceId }));
/** The title of a page that was visited, which comes later. */
export const nameVisit = (url: string, title: string) => quiet(client.request("browser_history_title", { url, title }));
/** What an address that is being typed may be, the best first. With nothing typed, the last ones. */
export const suggest = async (text: string, limit: number) => (await quiet(client.request<HistoryEntry[]>("browser_history_suggest", { text, limit }))) ?? [];
/** The last one first. Null when it could not be read. */
export const listVisits = (params: HistoryList) => quiet(client.request<HistoryEntry[]>("browser_history_list", params));
export const forgetVisit = (urlKey: string) => quiet(client.request("browser_history_delete", { urlKey }));
export const forgetVisits = () => client.request("browser_history_clear", {});

const keyOf = (id: string) => browserTab(id).key;
export const saveStack = (id: string, entriesJson: string, activeIndex: number) => quiet(client.request("browser_page_save", { pageId: keyOf(id), entriesJson, activeIndex }));
export const savedStack = (id: string) => quiet(client.request<PageSnapshot | null>("browser_page_get", { pageId: keyOf(id) }));
export const dropStack = (id: string) => quiet(client.request("browser_page_delete", { pageId: keyOf(id) }));
