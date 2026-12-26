import { useState } from "react";
import { Icon, type IconName } from "./Icon";

/** A site's own icon, or the one that stands for it. */
export function SiteIcon({ icon, none = "web" }: { icon: string | null; none?: IconName }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!icon || icon === broken) return <Icon name={none} size={15} />;
  return <img data-site-icon src={icon} alt="" draggable={false} onError={() => setBroken(icon)} className="size-[15px] rounded-[3px] object-contain" />;
}
