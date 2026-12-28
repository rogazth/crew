import { create } from "zustand";
import type { AttachedFile } from "../lib/blocks";
import { fileOf } from "../lib/paths";
import { pictureName } from "../lib/pictures";
import type { Source } from "./thumbnails";

/** A picture to look at. `file`: what it is saved as. `bytes`: it is here already, on its way to a machine. */
export type Shown = { id: string; name: string; file: string } & ({ source: Source } | { bytes: Blob });

/** What was pressed, and what was pressed on. In a chat it is one of all of its pictures; anywhere else, one of those beside it. */
export type Pressed = { picture: Shown; from: HTMLElement } & ({ sessionId: string } | { beside: readonly Shown[] });

/** The picture that is being looked at, and what had the keys before. On its own, so what opens the viewer does not load it. */
export const useViewer = create<{ open: (Pressed & { back: Element | null }) | null }>()(() => ({ open: null }));

export const viewPicture = (pressed: Pressed) => useViewer.setState({ open: { ...pressed, back: document.activeElement } });
export const leavePictures = () => useViewer.setState({ open: null });

/** By a message and the file it shows. Whoever draws one says it as `data-picture`, for the picture to go back there. */
const pictureId = (blockId: string, path: string): string => `${blockId} ${path}`;

type Placed = Shown & { source: Source };
/** One that came with a message, or that a tool made. */
export const attachedPicture = (blockId: string, { name, path }: Pick<AttachedFile, "name" | "path">, env: string): Placed => ({ id: pictureId(blockId, path), name, file: fileOf(name), source: { env, path } });
/** One that an agent wrote. */
export const writtenPicture = (blockId: string, words: string, source: Source): Placed => ({ id: pictureId(blockId, source.path), name: pictureName(words, source.path), file: fileOf(source.path), source });

/** A diagram, drawn as a picture of its own: alone. */
export function viewDiagram(bytes: Blob, from: HTMLElement) {
  const picture: Shown = { id: "diagram", name: "Diagram", file: "diagram.svg", bytes };
  viewPicture({ picture, from, beside: [picture] });
}
