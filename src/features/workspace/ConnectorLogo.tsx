import { Logo } from "../../kit/Logo";
import { crewHost } from "../../lib/host";
import { iconSrc } from "../../lib/icons";

/** An account's logo, from the app's own copy of it. */
export function ConnectorLogo({ name, logo, size }: { name: string; logo: string | null; size: number }) {
  return <Logo name={name} image={logo && iconSrc(logo, crewHost() !== undefined)} size={size} />;
}
