import type { IconName } from "./Icon";
import { pictureType } from "../lib/pictures";

export const fileIcon = (name: string): IconName => (pictureType(name) ? "image" : "file");
