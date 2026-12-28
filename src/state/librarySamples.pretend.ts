// Files for a library whose machine can't say what it has: made up. Those that are not words are real files (./samples), made for this
// and read only when one is opened.


const picture = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" viewBox="0 0 960 720">${body}</svg>`;

const HARBOUR = picture(`<defs>
<linearGradient id="s" x2="0" y2="1"><stop stop-color="#2b3a67"/><stop offset=".45" stop-color="#c96f6b"/><stop offset=".62" stop-color="#f7b267"/></linearGradient>
<linearGradient id="w" x2="0" y2="1"><stop stop-color="#e59a6a"/><stop offset=".3" stop-color="#7d5a78"/><stop offset="1" stop-color="#1f2a4d"/></linearGradient></defs>
<path fill="url(#s)" d="M0 0h960v440H0z"/><circle cx="610" cy="398" r="54" fill="#ffe3a8"/>
<path fill="#5a4668" d="M0 372q120-54 230-22t210-8 190 34 330-30v94H0z"/><path fill="#3f355a" d="M0 412q190-40 360-6t600-18v52H0z"/>
<path fill="url(#w)" d="M0 440h960v280H0z"/><g fill="#ffe3a8" opacity=".75"><path d="M560 452h100v5H560zM578 474h66v5h-66zM548 498h120v5H548zM590 526h44v5h-44zM566 556h84v5h-84z"/></g>
<g fill="#191f38"><path d="M180 540h210l-34 44H214z"/><path d="M274 340h7v200h-7z"/><path d="M288 360l86 158h-86zM266 392v126h-62z" fill="#f5e9da"/><path d="M700 490h96l-16 22h-64zM744 400h4v90h-4z"/><path d="M752 410l36 70h-36z" fill="#f5e9da"/></g>`);

const PLATES = picture(`<path fill="#e9dfd1" d="M0 0h960v720H0z"/><path fill="#dccfbd" d="M0 520h960v200H0z"/>
<g fill="#fff"><ellipse cx="300" cy="400" rx="190" ry="186"/><ellipse cx="668" cy="430" rx="150" ry="148"/></g>
<g fill="none" stroke="#d9cbb8" stroke-width="6"><circle cx="300" cy="400" r="138"/><circle cx="668" cy="430" r="106"/></g>
<path fill="#d9593d" d="M214 380c0-52 60-84 112-62s74 92 38 130-150-6-150-68z"/><path fill="#f0b84a" d="M330 442c30-26 78-8 74 26s-60 40-84 20-16-26 10-46z"/>
<g fill="#5f7d4e"><path d="M246 470c-38 4-62 34-56 48s50 4 66-16-2-33-10-32z"/><path d="M300 296c-4-34 22-62 38-58s8 48-10 64-27 4-28-6z"/><circle cx="640" cy="412" r="26"/><circle cx="694" cy="400" r="22"/><circle cx="676" cy="456" r="28"/></g>
<path fill="#8a7a66" d="M856 250h12v330h-12zM838 250h48v96a24 24 0 0 1-48 0z"/>`);

const ROUTE = picture(`<path fill="#eef0e6" d="M0 0h960v720H0z"/><path fill="#b9d7e4" d="M0 560q170-70 330-10t310-40 320 30v180H0z"/>
<path fill="#d3e2c0" d="M90 90h230v150H90zM610 300h240v130H610z"/><g stroke="#fff" stroke-width="20" fill="none"><path d="M0 300h960M420 0v560M0 130l420 170L960 60M700 170v340M150 300v250"/></g>
<path d="M150 470V300h270V160l280-28v170h130" fill="none" stroke="#2f6fde" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
<g fill="#fff" stroke="#2f6fde" stroke-width="10"><circle cx="150" cy="470" r="17"/><circle cx="420" cy="160" r="13"/><circle cx="700" cy="300" r="13"/></g><path fill="#e2483d" d="M830 312s-34-44-34-68a34 34 0 1 1 68 0c0 24-34 68-34 68z"/><circle cx="830" cy="242" r="12" fill="#fff"/>`);

const POSTER = picture(`<path fill="#f3c83f" d="M0 0h960v720H0z"/><circle cx="480" cy="372" r="160" fill="#e4572e"/><path fill="#17324d" d="M320 372a160 160 0 0 0 320 0z"/>
<g fill="#f7f1e3"><path d="M355 372h50v80h-50zM455 372h50v126h-50zM555 372h50v80h-50z"/></g>
<text x="480" y="178" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="64" fill="#17324d">STREET FAIR</text><text x="480" y="590" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="600" font-size="38" fill="#17324d">Saturday, ten to six</text>`);

const TRIP = `# A weekend in Lisbon

Two days, on foot, with one long lunch each.

## Saturday
- Coffee in Graça, then down through Alfama
- Tile museum before noon, it fills up later
- Ferry to Cacilhas for the sunset

## Sunday
- The flea market opens at 9:00 am
- Lunch at the river, table for four
- Train to the airport at 5:20 pm

> Good shoes. The streets are steep and polished.
`;
const BUDGET = `Item,Planned,Paid
Cabinets,2400,2380
Worktop,900,1040
Sink and tap,320,295
Tiles,480,480
Electrician,650,700
Paint,120,96
Lamps,210,0
Delivery,90,90
Handles,75,68
`;
const MENU = `# Dinner for eight

Everything but the fish can be made the day before.

## To start
Roasted peppers, bread, olives

## Main
Baked sea bream with potatoes and lemon

## Dessert
Almond cake, oranges

## To buy on Friday
- 2 sea breams, about 1.5 kg each
- 2 kg potatoes
- 6 lemons
`;
const LETTER = `# Letter to the landlord

Dear Mrs. Ferreira,

The kitchen tap has been leaking since the first of the month, and the plumber who came on Tuesday says that the pipe under the sink has to be replaced.

His quote is attached. Could you tell me by Friday whether he can go ahead?

Kind regards
`;
const PACKING = `# Packing list

- Passports
- Chargers and one adapter
- Rain jacket
- Swimsuit
- Medicine for the flight
- Book
`;
const GUESTS = `Name,Coming,Eats
Ana,yes,everything
Tom,yes,no fish
Lucía,maybe,everything
Omar,yes,vegetarian
Priya,no,
Jonas,yes,no nuts
`;

const NOTES = `# Tasting notes

Six olive oils, tried on bread, from the mildest to the strongest.

## The best three
1. Picual, green and bitter
2. Arbequina, soft, for cakes
3. Coratina, only for soup

Ask for the price of ten litres.
`;
const LAMP = `import board
import neopixel

# Warmer as the evening goes on
strip = neopixel.NeoPixel(board.D18, 60)

def glow(hour):
    warm = min(1, max(0, (hour - 17) / 5))
    for at in range(60):
        strip[at] = (255, int(190 - 90 * warm), int(120 - 110 * warm))

while True:
    glow(clock.hour)
    time.sleep(60)
`;

const HOUR = 3_600_000;
const NOW = Date.now();
const REAL = import.meta.glob<string>("./samples/*", { query: "?url&inline", import: "default" });
const read = new Map<string, Promise<Blob>>();
/** One of ./samples, decoded here: the window's policy lets nothing fetch a `data:` address. */
const realOne = (name: string): Promise<Blob> =>
  read.get(name) ??
  read
    .set(
      name,
      REAL[`./samples/${name}`]!().then((url) => new Blob([Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (letter) => letter.charCodeAt(0))])),
    )
    .get(name)!;

/** Name, how many hours ago, who it is from, and what it holds, or how large the one in ./samples is. A new one goes last: what was done to one is kept by its place here. */
const FILES: [string, number, string, string | number][] = [
  ["Harbour at dusk.svg", 2, "trip", HARBOUR],
  ["Weekend in Lisbon.md", 3, "trip", TRIP],
  ["Kitchen budget.csv", 5, "kitchen", BUDGET],
  ["Contract.pdf", 7, "kitchen", 43_989],
  ["Walking route.svg", 26, "trip", ROUTE],
  ["Dinner for eight.md", 28, "nora", MENU],
  ["Fair stalls.pptx", 30, "fair", 10_268],
  ["Set table.svg", 72, "nora", PLATES],
  ["Letter to the landlord.md", 75, "kitchen", LETTER],
  ["Guests.csv", 98, "nora", GUESTS],
  ["Evening lamp.py", 120, "kitchen", LAMP],
  ["Street fair poster.svg", 250, "fair", POSTER],
  ["Packing list.md", 270, "trip", PACKING],
  ["Opening hours.mp3", 660, "fair", 192_261],
  ["Olive oils.md", 330, "nora", NOTES],
  ["Receipts.zip", 400, "kitchen", 25_971],
  ["Lisbon itinerary.docx", 4, "trip", 3_334],
  ["Fair takings.xlsx", 6, "fair", 3_294],
  ["Kitchen plan.webm", 8, "kitchen", 266_177],
  ["Tram 28.jpg", 27, "trip", 148_720],
];

/** What the person would have put away, by the file's name. */
export const SAMPLE_FOLDERS = ["House", "House/Receipts", "Travel"];
const PUT: Record<string, string> = { "Contract.pdf": "House", "Letter to the landlord.md": "House", "Receipts.zip": "House/Receipts", "Packing list.md": "Travel" };

export type Sample = { id: string; name: string; size: number; sentAt: number; from: string; folder: string | null; /** What it holds, as it would be on a disk. */ holds: () => Promise<Blob> };

export const SAMPLES: Sample[] = FILES.map(([name, hours, from, held], at) => {
  const words = typeof held === "string" ? new Blob([held]) : null;
  return {
    id: `sample-${at}`,
    name,
    size: words ? words.size : (held as number),
    sentAt: NOW - hours * HOUR,
    from,
    folder: PUT[name] ?? null,
    holds: words ? () => Promise.resolve(words) : () => realOne(name),
  };
});

/** Who they would be from: a name, and whether it is a bot. */
export const SAMPLE_FROM: Record<string, [name: string, bot: boolean]> = { trip: ["Trip to Lisbon", false], kitchen: ["New kitchen", false], nora: ["Nora", true], fair: ["Street fair", false] };
