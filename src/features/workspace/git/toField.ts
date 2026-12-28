/** Gives the keys to the field a link is pasted in, on the page `from` is in. */
export const toField = (from: Element | null) => from?.closest("main, [role=dialog]")?.querySelector<HTMLElement>("[role=combobox]")?.focus({ preventScroll: true });
