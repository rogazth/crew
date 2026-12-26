import { create } from "zustand";
import { client } from "../lib/client";
import { LOCAL } from "../lib/client/registry";
import { avatarUri, botAvatarSetting, loadAvatarStyle, parseBotAvatar, parseFaces, uncut, type BotAvatarId, type BotFace, type BotFaces } from "../lib/botAvatar";
import type { SettingRow, SettingsChanged } from "../lib/protocol";

type AvatarStyle = Awaited<ReturnType<typeof loadAvatarStyle>>;

type Faces = {
  /** The style every bot is drawn in, unless it was given a face of its own. */
  style: BotAvatarId;
  chosen: BotFaces;
  /** The styles loaded so far: each is a file of its own. */
  loaded: Partial<Record<BotAvatarId, AvatarStyle>>;
};

const useFaces = create<Faces>()(() => ({ style: botAvatarSetting.fallback, chosen: {}, loaded: {} }));

function draw({ style, loaded }: Faces, face: BotFace | undefined, seed: string, awake: boolean): string | null {
  const id = face?.style ?? style;
  const drawn = loaded[id];
  return drawn ? avatarUri(id, drawn, face?.seed ?? seed, awake) : null;
}

/** A bot's face as an image, awake while it works; null until its style has loaded. */
export const useFace = (sessionId: string, awake: boolean): string | null => useFaces((state) => draw(state, state.chosen[sessionId], sessionId, awake));

/** The face a seed draws, for no bot yet. */
export const useSeedFace = (seed: string): string | null => useFaces((state) => draw(state, undefined, seed, false));

/** The same one awake and whole, and how much larger than its place it is drawn. */
export function useBigFace(seed: string): { drawn: string | null; by: number } {
  const style = useFaces((state) => state.style);
  const drawn = useFaces(({ loaded }) => (loaded[style] ? avatarUri(style, loaded[style], seed, true, true) : null));
  return { drawn, by: uncut(style) };
}

/** A bot's own, whole, awake or at rest. */
export function useOwnFace(sessionId: string, awake: boolean): { drawn: string | null; by: number } {
  const style = useFaces((state) => state.chosen[sessionId]?.style ?? state.style);
  const seed = useFaces((state) => state.chosen[sessionId]?.seed ?? sessionId);
  const drawn = useFaces(({ loaded }) => (loaded[style] ? avatarUri(style, loaded[style], seed, awake, true) : null));
  return { drawn, by: uncut(style) };
}

/** What a bot's face is drawn from, and in which style when that is its own. */
export const useFaceOf = (sessionId: string): BotFace => useFaces((state) => state.chosen[sessionId]) ?? NONE;
const NONE: BotFace = {};

function put(change: Partial<Faces>) {
  useFaces.setState(change);
  const { style, chosen, loaded } = useFaces.getState();
  for (const id of new Set([style, ...Object.values(chosen).flatMap((face) => face.style ?? [])])) {
    if (loaded[id]) continue;
    void loadAvatarStyle(id)
      .then((made) => useFaces.setState((state) => ({ loaded: { ...state.loaded, [id]: made } })))
      .catch(() => {});
  }
}

function takeStyle(rows: readonly SettingRow[]) {
  const row = rows.find((setting) => setting.key === botAvatarSetting.key);
  if (row) put({ style: parseBotAvatar(row.value) });
}

const KEY = "bot:faces";
/** Those given here: what is read may be from before. */
let given: BotFaces = {};

const readKept = async () => parseFaces(await client.request<string | null>("state_get", { key: KEY }));

const readChosen = () =>
  readKept()
    .then((kept) => put({ chosen: { ...kept, ...given } }))
    .catch(() => {});

let keeping: Promise<void> = Promise.resolve();

/** Gives a bot a face of its own: at once here, and kept with the others there are by then. */
export function giveFace(sessionId: string, face: BotFace) {
  given = { ...given, [sessionId]: face };
  put({ chosen: { ...useFaces.getState().chosen, ...given } });
  keeping = keeping
    .then(async () => client.request<void>("state_set", { key: KEY, value: JSON.stringify({ ...(await readKept()), [sessionId]: face }) }))
    .catch(() => {});
}

export function startFaces() {
  void client.request<SettingRow[]>("settings_list", {}, LOCAL).then(takeStyle).catch(() => {});
  void readChosen();
  put({});
  client.on("settings-changed", (payload, env) => {
    if (env === LOCAL) takeStyle((payload as SettingsChanged).rows);
  });
  // A conversation split off a terminal comes with the face the terminal showed.
  client.on("session-created", () => void readChosen());
}
