import { useSyncExternalStore } from "react";

/* The address: #/seccion/detalle?clave=valor. Everything worth sharing or coming back to lives in it. */
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
addEventListener("hashchange", emit);
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  return { parts: path.split("/").filter(Boolean), query: Object.fromEntries(new URLSearchParams(query)) as Record<string, string> };
}
export const href = (path: string, query: Record<string, string | undefined> = {}) => {
  const q = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => !!e[1])).toString();
  return `#/${path}${q ? `?${q}` : ""}`;
};
/** Changes the query and stays in the same place of the history. */
export function setQuery(patch: Record<string, string | undefined>) {
  const [path = "", query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  history.replaceState(null, "", href(path, { ...Object.fromEntries(new URLSearchParams(query)), ...patch }));
  emit();
}

/* What the user thinks of each thing. Goes to data/marks.json, with a copy in the browser. */
export type Verdict = "si" | "partes" | "no";
export interface Mark { v?: Verdict; note?: string; title?: string; at?: string }
let marks: Record<string, Mark> = JSON.parse(localStorage.getItem("taller.marks") ?? "{}");
const markListeners = new Set<() => void>();
const markEmit = () => markListeners.forEach((l) => l());
fetch("/api/marks").then((r) => r.json()).then((m: Record<string, Mark>) => { if (Object.keys(m).length) { marks = m; markEmit(); } }).catch(() => {});
export const useMarks = () => useSyncExternalStore((l) => (markListeners.add(l), () => void markListeners.delete(l)), () => marks);
let saving = 0;
export function setMark(id: string, patch: Mark) {
  const next: Mark = { ...marks[id], ...patch, at: new Date().toISOString() };
  marks = { ...marks, [id]: next };
  if (!next.v && !next.note) delete marks[id];
  localStorage.setItem("taller.marks", JSON.stringify(marks));
  markEmit();
  clearTimeout(saving);
  saving = window.setTimeout(() => void fetch("/api/marks", { method: "POST", body: JSON.stringify(marks) }).catch(() => {}), 300);
}

/* The lab's own theme. */
const themeListeners = new Set<() => void>();
export const labTheme = () => (document.documentElement.dataset.theme as "light" | "dark") ?? "light";
export function setLabTheme(t: "light" | "dark") {
  document.documentElement.dataset.theme = t;
  localStorage.setItem("taller.theme", t);
  themeListeners.forEach((l) => l());
}
setLabTheme((new URLSearchParams(location.search).get("theme") as "light" | "dark" | null) ?? (localStorage.getItem("taller.theme") as "light" | "dark" | null) ?? "light");
export const useLabTheme = () => useSyncExternalStore((l) => (themeListeners.add(l), () => void themeListeners.delete(l)), labTheme);
