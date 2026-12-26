/** Something that was pressed goes away with the focus: it passes to where one writes next. */
export const toWriter = () => document.activeElement?.closest(".chat")?.querySelector<HTMLElement>(".write textarea")?.focus({ preventScroll: true });
