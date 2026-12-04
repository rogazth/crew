import type { Style, StyleDefinition } from "@dicebear/core";
import { useEffect, useState } from "react";
import { avatarColor, inkOf, loadAvatarStyle, type BotAvatarId } from "../lib/botAvatar";
import { useBotAvatar } from "./useBotAvatar";
import { useBotFaces } from "./useBotFaces";

/**
 * The bot's face color as text on the chat's grey (`inkOf`), for a mention that names it;
 * undefined until its face's style has loaded, or for a style that resolves no color.
 */
export function useBotInk(seed: string): string | undefined {
  const { avatar } = useBotAvatar();
  const picked = useBotFaces()[seed];
  const id = picked?.style ?? avatar;
  const drawn = picked?.seed ?? seed;
  const [loaded, setLoaded] = useState<{ id: BotAvatarId; style: Style<StyleDefinition> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadAvatarStyle(id)
      .then((next) => !cancelled && setLoaded({ id, style: next }))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id]);
  if (!seed || loaded?.id !== id) return undefined;
  const color = avatarColor(id, loaded.style, drawn);
  return color ? inkOf(color) : undefined;
}
