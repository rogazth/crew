import { useEffect, useEffectEvent, useState } from "react";
import { NotRead } from "../../lib/fileProblem";
import { extOf } from "../../lib/library";
import { viewOf } from "../../lib/fileViews";
import { Waiting } from "../Waiting";
import type { ViewProps } from "./useBytes";

/** These hold a sound with no picture too, and by that name. */
const MAY_BE_SOUND = new Set(["webm", "ogv"]);

/** A sound or a video, with the browser's own controls. It is read as it plays, wherever something serves its address. */
export default function Player({ name, source, onFail }: ViewProps) {
  const [src, setSrc] = useState<string | null>(null);
  const [quiet, setQuiet] = useState(viewOf(name) === "sound");
  const fail = useEffectEvent(onFail);
  useEffect(() => {
    const stop = new AbortController();
    let made: string | null = null;
    void (async () => {
      const address = await source.address();
      if (!address) {
        const bytes = await source.bytes(stop.signal);
        if (!stop.signal.aborted) made = URL.createObjectURL(bytes);
      }
      if (!stop.signal.aborted) setSrc(address ?? made);
    })().catch((failure: unknown) => stop.signal.aborted || fail(failure));
    return () => {
      stop.abort();
      if (made) URL.revokeObjectURL(made);
    };
  }, [source]);
  if (!src) return <Waiting />;
  const shared = { src, controls: true, preload: "metadata", controlsList: "nodownload noremoteplayback", "aria-label": name, onError: () => onFail(new NotRead("unplayable")) } as const;
  if (quiet) return <audio {...shared} className="m-auto w-full max-w-[560px]" />;
  return (
    <video
      {...shared}
      playsInline
      disableRemotePlayback
      onLoadedMetadata={({ currentTarget }) => {
        if (currentTarget.videoWidth > 0) return;
        // Its picture is in a way that is not played here, and a sound alone would pass for all of it.
        if (MAY_BE_SOUND.has(extOf(name))) setQuiet(true);
        else onFail(new NotRead("unplayable"));
      }}
      className="m-auto max-h-full min-h-0 max-w-full rounded-r2 bg-black"
    />
  );
}
