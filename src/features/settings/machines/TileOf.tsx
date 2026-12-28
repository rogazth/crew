import { MachineTile } from "./MachineTile";

/** The picture of a machine that is not in the list yet, by its system: one that is not a laptop's kind is a server's. */
export const TileOf = ({ os, off = false, size }: { os: string; off?: boolean; size?: number }) => <MachineTile local={/mac|windows/i.test(os)} off={off} {...(size && { size })} />;
