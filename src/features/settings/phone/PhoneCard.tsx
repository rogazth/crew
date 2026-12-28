import { phoneLine, type Phone } from "../../../lib/phones";
import { DeviceCard } from "../machines/DeviceCard";
import { PhoneTile } from "../machines/MachineTile";

/** One of the person's phones, in the list of their devices: it came by itself, and there is nothing to do to it. */
export const PhoneCard = ({ phone }: { phone: Phone }) => <DeviceCard id={null} name={phone.name} tile={<PhoneTile off={!phone.on} size={40} />} line={phoneLine(phone)} off={!phone.on} />;
