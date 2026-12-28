/** The list a menu of the composer shows. The keys stay in the field, so its light is moved from there, and nothing is drawn again. */
const LIT = "data-highlighted";
const rowsOf = (list: Element) => [...list.querySelectorAll<HTMLElement>("[role=option]")];

/** The field the list is of. */
const fieldOf = (list: Element) => list.closest(".writer")?.querySelector("[data-write]");

/** The lit row is the one whoever listens hears of, though the keys never leave the field. */
export function light(list: Element, row: HTMLElement | undefined) {
  for (const lit of list.querySelectorAll(`[${LIT}]`)) {
    if (lit === row) continue;
    lit.removeAttribute(LIT);
    lit.ariaSelected = "false";
  }
  if (!row) return;
  row.setAttribute(LIT, "");
  row.ariaSelected = "true";
  fieldOf(list)?.setAttribute("aria-activedescendant", row.id);
}

/** While the list is there the field is what chooses from it. Answers what makes it only a field again. */
export function lead(list: Element): () => void {
  const field = fieldOf(list);
  const says = { role: "combobox", "aria-autocomplete": "list", "aria-haspopup": "listbox", "aria-expanded": "true", "aria-controls": list.id };
  const before = Object.keys(says).map((name) => [name, field?.getAttribute(name) ?? null] as const);
  for (const [name, value] of Object.entries(says)) field?.setAttribute(name, value);
  return () => {
    field?.removeAttribute("aria-activedescendant");
    for (const [name, was] of before) {
      if (was === null) field?.removeAttribute(name);
      else field?.setAttribute(name, was);
    }
  };
}

/** Whether the key was the menu's. */
export function pressSheet(list: Element, key: string): boolean {
  const rows = rowsOf(list);
  const at = rows.findIndex((row) => row.hasAttribute(LIT));
  if (rows.length === 0) return false;
  if (key === "ArrowDown" || key === "ArrowUp") {
    const next = rows[(at + (key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]!;
    light(list, next);
    next.scrollIntoView({ block: "nearest" });
    return true;
  }
  if (key !== "Enter" && key !== "Tab") return false;
  (rows[at] ?? rows[0]!).click();
  return true;
}

/** What the lit row would write, when no other would write the same: which of two alike is meant has to be picked. */
export function wordLit(list: Element): string | undefined {
  const word = list.querySelector<HTMLElement>(`[${LIT}]`)?.dataset.word;
  return rowsOf(list).filter((row) => row.dataset.word === word).length === 1 ? word : undefined;
}
