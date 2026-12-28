export const LINK_CHANNELS = { icon: "links:icon", page: "links:page" } as const;

/** What a page says of itself for whoever links to it. Its words are words: nothing in them is read as HTML. */
export type PageSays = { title: string; description: string; image: string | null };

/** What is asked of the web for the links that are drawn, by main or by the host of the page: with no cookies, and only of public addresses (electron/links). */
export type LinksHost = {
  /** A site's icon, by its origin alone. Null: it has none that can be drawn. Undefined: it could not be asked. */
  icon(origin: string): Promise<string | null | undefined>;
  /** Null: the page says nothing. Undefined: it could not be asked. */
  page(url: string): Promise<PageSays | null | undefined>;
};
