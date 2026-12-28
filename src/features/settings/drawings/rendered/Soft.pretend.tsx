import type { DrawingName } from "../Drawing";
import central from "./soft/central.webp";
import computers from "./soft/computers.webp";
import phone from "./soft/phone.webp";
import ready from "./soft/ready.webp";
import unplugged from "./soft/unplugged.webp";

const LIT: Record<DrawingName, string> = { computers, phone, unplugged, ready, central };

/** The solids of Things.tsx themselves, under a wide lamp: each drawing with its 0 where it has it. */
export const Soft = ({ of }: { of: DrawingName }) => <img src={LIT[of]} alt="" draggable={false} width={236} height={224} className="pointer-events-none absolute top-0 left-0 max-w-none" />;
