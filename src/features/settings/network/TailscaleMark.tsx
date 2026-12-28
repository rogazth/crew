import mark from "../../../assets/connectors/tailscale.svg";

/** Tailscale's own mark (from its web client, BSD-3), in the ink of the words it stands before. */
export const TailscaleMark = () => <i aria-hidden className="block size-3.5 flex-none bg-current" style={{ mask: `url("${mark}") center / contain no-repeat` }} />;
