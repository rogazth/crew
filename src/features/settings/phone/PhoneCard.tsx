import { Icon } from "../../../kit/Icon";
import { systemOf, type Phone } from "../../../lib/phones";
import { DeviceCard } from "../machines/DeviceCard";
import { PhoneTile } from "../machines/MachineTile";

/** One of the person's phones, in the list of their devices. `trouble`: why it can't get in. */
export function PhoneCard({ phone: { id, name, kind, on }, trouble, from }: { phone: Phone; trouble: string | null; from: boolean }) {
  const how = on ? "On" : "Off";
  const system = systemOf(kind);
  return (
    <DeviceCard
      id={id}
      name={name}
      tile={<PhoneTile off={!on} size={40} />}
      line={trouble ?? (system ? `${how}, ${system}` : how)}
      bad={trouble !== null}
      off={!on}
      from={from}
      end={<Icon name="chevron-right" size={14} className="mr-1 text-faint" />}
    />
  );
}
