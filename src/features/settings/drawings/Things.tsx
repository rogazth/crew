import { AMBER, BACK, FRONT, GREEN, INNER, ORANGE, PALE, ROUND, seen, shape, SLATE, WHITE, type Spot, type Tones } from "./isometry";
import { Sheet, type Place } from "./Sheet";
import { Solid } from "./Solid";

/** What a page does on its screen. */
const UP = [0, -5] as const;

/** Lines of writing on a page. */
const Words = ({ at: [x, y], long }: { at: Place; long: readonly number[] }) => (
  <g strokeWidth="5" strokeLinecap="round">
    {long.map((wide, line) => (
      <path key={line} d={`M${x + 2.5} ${y + line * 11}h${wide - 5}`} stroke={line === 0 ? "#b9c3d6" : "#dde3ee"} />
    ))}
  </g>
);

const PHONE = shape("front", [0, 0, 0], [80, 164, 11], ROUND, SLATE);
const PHONE_PAGE = shape("front", [14, 1.5, -34], [52, 60, 1.5], INNER, WHITE);
const PHONE_PANEL = shape("front", [6, 3, -78], [68, 80, 3], INNER, FRONT);
/** For a banner, whose lower edge cuts it: a phone, with a page that comes up on it. */
export const Phone = () => {
  const from = [121, 12] as const;
  return (
    <>
      <Sheet from={from}>
        <Solid {...PHONE}>
          <rect x="6" y="6" width="68" height="152" rx={INNER} fill={BACK.front} />
          <path d="M33 15h14" stroke="#fff" strokeOpacity=".55" strokeWidth="3.5" strokeLinecap="round" />
        </Solid>
      </Sheet>
      <Sheet from={from} by={UP}>
        <Solid {...PHONE_PAGE}>
          <Words at={[8, 12]} long={[24, 36, 30]} />
        </Solid>
      </Sheet>
      <Sheet from={from}>
        <Solid {...PHONE_PANEL} />
      </Sheet>
    </>
  );
};

/** The parts of a laptop that wide, that deep and with a lid that high, open, the back corner of its keys at 0. */
const laptop = (wide: number, deep: number, high: number) => ({
  wide,
  deep,
  high,
  keys: shape("up", [0, 0, 0], [wide, deep, 7], ROUND, PALE),
  lid: shape("front", [0, 7, high], [wide, high, 5], ROUND, SLATE),
  page: shape("front", [wide * 0.2, 8, high * 0.82], [wide * 0.6, high * 0.5, 1], INNER, WHITE),
  panel: shape("front", [5, 9, high * 0.45], [wide - 10, high * 0.45 - 5, 2], INNER, FRONT),
});
const Laptop = ({ of: { wide, deep, high, keys, lid, page, panel }, from }: { of: ReturnType<typeof laptop>; from: Place }) => (
  <>
    <Sheet from={from}>
      <Solid {...keys}>
        <rect x="9" y="17" width={wide - 18} height={deep - 37} rx="3.5" fill="#9aa5bd" />
        <rect x={wide / 2 - 15} y={deep - 15} width="30" height="10" rx="2.5" fill="#bcc5d7" />
      </Solid>
      <Solid {...lid}>
        <rect x="5" y="5" width={wide - 10} height={high - 10} rx={INNER} fill={BACK.front} />
      </Solid>
    </Sheet>
    <Sheet from={from} by={UP}>
      <Solid {...page}>
        <Words at={[7, 9]} long={[wide * 0.24, wide * 0.42]} />
      </Solid>
    </Sheet>
    <Sheet from={from}>
      <Solid {...panel} />
    </Sheet>
  </>
);

const BAYS = [0, 1, 2];
/** Another computer, its three bays with a light on each: that far to the right, and its front that far to the left. */
const server = ([x, y]: Place, [wide, high, deep]: Spot, bay: number) => ({
  bay,
  box: shape("front", [x, y, high], [wide, high, deep], ROUND, SLATE),
  bays: BAYS.map((nth) => shape("front", [x + 6, y + 2, high - 6 - nth * (bay + 4)], [wide - 12, bay, 2], INNER, PALE)),
});
const Server = ({ of: { bay, box, bays }, from }: { of: ReturnType<typeof server>; from: Place }) => (
  <Sheet from={from}>
    <Solid {...box} />
    {bays.map((one, nth) => (
      <Solid key={nth} {...one} bright={0.8}>
        <circle cx={bay / 2 + 1} cy={bay / 2} r={bay * 0.18} fill="#1fae76" />
        <path d={`M${bay + 4} ${bay / 2}H${one.wide - 9}`} stroke={SLATE.front} strokeWidth="4" strokeLinecap="round" />
      </Solid>
    ))}
  </Sheet>
);

const FIRST = laptop(92, 58, 60);
const SECOND = server([130, 22], [48, 76, 36], 18.7);
export const Computers = () => (
  <>
    <Laptop of={FIRST} from={[60, 58]} />
    <Server of={SECOND} from={[60, 58]} />
  </>
);

const PLATE = shape("front", [0, 0, 0], [66, 66, 9], ROUND, FRONT);
/** How far from the socket the pins begin: enough for nothing of them to be seen over it. */
const OUT = 82;
const PINS = [22, 38].map((x) => shape("front", [x, OUT, -25], [6, 16, 24], 2, PALE));
const PLUG = shape("front", [12, OUT + 36, -12], [42, 42, 38], ROUND, ORANGE);
const COLLAR = shape("front", [24, OUT + 42, -24], [18, 18, 6], 9, ORANGE);
/** Out of the plug, along the ground to the left, and then away from it. */
const CORD = `M${seen([33, OUT + 42, -33]).join(" ")}L${seen([33, OUT + 52, -33]).join(" ")}Q${seen([33, OUT + 68, -33]).join(" ")} ${seen([17, OUT + 68, -33]).join(" ")}L${seen([-4, OUT + 68, -33]).join(" ")}`;
/** A plug that is out of its socket, and goes a little further. */
export const Unplugged = () => {
  const from = [150, 12] as const;
  return (
    <>
      <Sheet from={from}>
        <Solid {...PLATE}>
          <circle cx="33" cy="33" r="23" fill={BACK.front} />
          <path d="M25 27v12M41 27v12" stroke="#0f4f9c" strokeWidth="6" strokeLinecap="round" />
        </Solid>
      </Sheet>
      <Sheet from={from} by={[-5.2, 3]}>
        {PINS.map((pin, nth) => (
          <Solid key={nth} {...pin} />
        ))}
        <Solid {...PLUG} />
        <Solid {...COLLAR} />
        <path d={CORD} fill="none" stroke={ORANGE.side} strokeWidth="8" strokeLinecap="round" />
        <path d={CORD} transform="translate(0 -1.5)" fill="none" stroke={ORANGE.front} strokeWidth="3.5" strokeLinecap="round" />
      </Sheet>
    </>
  );
};

const TICK = "M-11.5 .8-3.8 8.5 11.8-7.5";
const STAR = "M0-14.5 4.26-5.87 13.79-4.48 6.9 2.24 8.52 11.73 0 7.25-8.52 11.73-6.9 2.24-13.79-4.48-4.26-5.87Z";

const OWN = laptop(104, 58, 68);
const FROM = [96, 70] as const;
const coin = (tones: Tones) => shape("front", [97, 40, 50], [44, 44, 8], 21.99, tones);
const [DONE, MAIN] = [coin(GREEN), coin(AMBER)];
/** A device that is in: it has its tick. */
export const Ready = () => (
  <>
    <Laptop of={OWN} from={FROM} />
    <Sheet from={FROM}>
      <Solid {...DONE}>
        <path d={TICK} transform="translate(22 22) rotate(-16)" fill="none" stroke="#fff" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
      </Solid>
    </Sheet>
  </>
);

/** The computer that keeps everything: the one with the star. */
export const Central = () => (
  <>
    <Laptop of={OWN} from={FROM} />
    <Sheet from={FROM}>
      <Solid {...MAIN}>
        <path d={STAR} transform="translate(22 22)" fill="#fff" stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" />
      </Solid>
    </Sheet>
  </>
);
