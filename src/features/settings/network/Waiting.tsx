import { Spinner } from "../../../kit/Signal";

/** Something is being done outside, with nothing to press here: it goes on by itself once it is. */
export const Waiting = ({ of = "Tailscale" }: { of?: string }) => (
  <span role="status" className="flex h-8 items-center gap-2 text-label text-t3">
    <Spinner />
    Waiting for {of}
  </span>
);
