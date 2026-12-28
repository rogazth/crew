import { TeamMenu } from "./TeamMenu.pretend";
import { useTeamLook } from "./teamLook";

/** Puts the menu that is to come in the place of the one there is. */
export const begin = () => useTeamLook.setState({ Menu: TeamMenu });
