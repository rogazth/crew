import "../../../kit/webIcons";
import { AppTile } from "../../../kit/AppRow";
import { Logo } from "../../../kit/Logo";
import { crewHost } from "../../../lib/host";
import { iconSrc } from "../../../lib/icons";

/** A connector's logo, from the app's own copy of it: the window asks no stranger for a picture. */
export function ConnectorLogo({ name, logo }: { name: string; logo: string | null }) {
  return (
    <AppTile>
      <Logo name={name} image={logo && iconSrc(logo, crewHost() !== undefined)} size={18} />
    </AppTile>
  );
}
