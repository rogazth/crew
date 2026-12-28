import { AppTile } from "../../../kit/AppRow";
import { Icon } from "../../../kit/Icon";
import { Logo } from "../../../kit/Logo";

/** An app's logo as a line of a menu has it. One that has none, as a server of the person's own, has the icon of all of them. */
export const AppPicture = ({ name, image }: { name: string; image: string | null }) => (
  <AppTile size={24}>
    <Logo name={name} image={image} size={16} none={<Icon name="connectors" size={14} className="text-t2" />} />
  </AppTile>
);
