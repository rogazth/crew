import { Icon } from "../../kit/Icon";
import { goBackScreen } from "./ways";

/** The one way back, over every page: to what is a level up, or to what this was opened from. */
export function PhoneBack() {
  return (
    <button type="button" aria-label="Back" className="phone-back" onClick={goBackScreen}>
      <Icon name="chevron-left" size={22} />
    </button>
  );
}
