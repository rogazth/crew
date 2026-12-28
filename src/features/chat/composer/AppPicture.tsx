import { AppTile } from "../../../kit/AppRow";
import { Logo } from "../../../kit/Logo";

/** An app's logo as a line of a menu has it. */
export const AppPicture = ({ name, image }: { name: string; image: string | null }) => (
  <AppTile size={24}>
    <Logo name={name} image={image} size={16} />
  </AppTile>
);
