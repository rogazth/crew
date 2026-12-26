import Anonymous from "@hugeicons/core-free-icons/AnonymousIcon";
import ArrowLeftRight from "@hugeicons/core-free-icons/ArrowLeftRightIcon";
import ArrowRight02 from "@hugeicons/core-free-icons/ArrowRight02Icon";
import Code from "@hugeicons/core-free-icons/CodeIcon";
import Cookie from "@hugeicons/core-free-icons/CookieIcon";
import Download04 from "@hugeicons/core-free-icons/Download04Icon";
import LinkSquare02 from "@hugeicons/core-free-icons/LinkSquare02Icon";
import Location01 from "@hugeicons/core-free-icons/Location01Icon";
import Mic01 from "@hugeicons/core-free-icons/Mic01Icon";
import MinusSign from "@hugeicons/core-free-icons/MinusSignIcon";
import Notification01 from "@hugeicons/core-free-icons/Notification01Icon";
import Printer from "@hugeicons/core-free-icons/PrinterIcon";
import SmartPhone01 from "@hugeicons/core-free-icons/SmartPhone01Icon";
import SquareLock02 from "@hugeicons/core-free-icons/SquareLock02Icon";
import Tablet01 from "@hugeicons/core-free-icons/Tablet01Icon";
import TabletSmartphone from "@hugeicons/core-free-icons/TabletSmartphoneIcon";
import Video01 from "@hugeicons/core-free-icons/Video01Icon";
import ZoomIn from "@hugeicons/core-free-icons/ZoomInIcon";
import { webIcons, type WebIcon } from "./iconsLater";

/** Importing this is enough. */
Object.assign(webIcons, {
  camera: Video01,
  code: Code,
  cookies: Cookie,
  download: Download04,
  external: LinkSquare02,
  forward: ArrowRight02,
  location: Location01,
  lock: SquareLock02,
  microphone: Mic01,
  minus: MinusSign,
  notifications: Notification01,
  phone: SmartPhone01,
  print: Printer,
  private: Anonymous,
  responsive: TabletSmartphone,
  swap: ArrowLeftRight,
  tablet: Tablet01,
  zoom: ZoomIn,
} satisfies Record<WebIcon, unknown>);
