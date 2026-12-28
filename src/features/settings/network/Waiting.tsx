import { Spinner } from "../../../kit/Signal";

/** Something is being done in Tailscale, outside: it goes on from here by itself once it is. */
export const Waiting = () => (
  <span role="status" className="flex h-8 items-center gap-2 text-label text-t3">
    <Spinner />
    Waiting for Tailscale
  </span>
);
