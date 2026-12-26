/** The last name of a path. */
export const fileOf = (path: string): string => path.split("/").findLast(Boolean) ?? path;

/** The folder it is in; nothing for a bare name. */
export const folderOf = (path: string): string => path.replace(/\/*[^/]*\/*$/, "");

export const hostOf = (url: string): string => URL.parse(url)?.host || url;

/** The root says how much it is. */
export const placeSaid = (path: string): string => (path === "/" ? "/ (the whole disk)" : path);
