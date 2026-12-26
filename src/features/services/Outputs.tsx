import { useState } from "react";
import { PagePart } from "../../kit/Page";
import { Signal } from "../../kit/Signal";
import type { Service } from "../../lib/services";
import { commandRun } from "../../state/services";
import { Output } from "./Output";
import { RunGroup } from "./RunLine";
import { liveSpots, type Spot } from "./runs";

/** What a service writes. Where it has run in several places one is read at a time, always in the same spot, and the others are one press away. */
export function Outputs({ service, spots, held }: { service: Service; spots: Spot[]; held: boolean }) {
  const ran = spots.filter(({ run }) => run);
  // What it left before Crew was opened is still there to read, in the main folder.
  const places = ran.length > 0 ? ran : spots.slice(0, 1);
  const [chosen, choose] = useState(() => (places.find(({ standing }) => standing === "failed") ?? liveSpots(places)[0] ?? places[0]!).place);
  const { place, name, standing } = places.find((spot) => spot.place === chosen) ?? places[0]!;
  const several = places.length > 1;
  return (
    <PagePart
      name="Output"
      among={
        several && (
          <div role="group" aria-label="Output of" className="-ml-2 flex flex-wrap gap-0.5 @min-[560px]:ml-0">
            {places.map((spot) => (
              <button
                key={spot.place ?? ""}
                type="button"
                aria-pressed={spot.place === place}
                title={spot.place ?? undefined}
                className="flex h-7 max-w-56 min-w-0 items-center gap-1.5 rounded-r2 px-2 text-label text-t3 transition-colors duration-120 hover:text-t1 aria-pressed:bg-on aria-pressed:text-t1"
                onClick={() => choose(spot.place)}
              >
                <span className="truncate">{spot.name}</span>
                {spot.standing === "failed" && <Signal light="stopped" />}
              </button>
            ))}
          </div>
        )
      }
      actions={several && <RunGroup standing={standing} of={`in ${name}`} held={held} onRun={(command) => void commandRun(service.id, place, command)} />}
    >
      <Output key={place} service={service} place={place} />
    </PagePart>
  );
}
