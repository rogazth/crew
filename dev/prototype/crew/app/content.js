// PROTOTYPE, throwaway. What the agents made: files that carry who changed what, and the talk around them.
window.CONTENT = {
  /* stress: more files, with long names, long folders and emoji. */
  more() {
    let n = 0;
    const b = (t, x, o = {}) => ({ id: "z" + ++n, t, x, ...o });
    const doc = (h, by) => ({ by, blocks: [b("h1", h), b("p", "Averyveryverylongwordwithoutanyspaces_" + "x".repeat(90)), b("p", "週次レポートの下書きと関係者への共有。" + "Text that goes on and on. ".repeat(12)), b("todo", "A task with a very long name that has to wrap onto a second line at least, maybe a third one")] });
    const F1 = "Quarterly planning for the whole company, every team and every region", F2 = "週次レポート", F3 = "🚀 Launch";
    const o = {};
    [
      ["🧾 Receipts 2026.pdf", F3, null],
      ["🚀 Launch plan.md", F3, "b:Manager"],
      ["週次レポートの下書きと関係者への共有.md", F2, "b:Personal"],
      ["Final_final_v7_REALLY_final_approved_by_legal_and_finance_and_the_board_2026-12-23_revised.docx", F1, "b:Manager"],
      ["Quarterly numbers for the board, with the long appendix and the footnotes.xlsx", F1, null],
      ["a.md", "", null],
      ["Meeting notes from the offsite in Porto Alegre with all the action items.md", F1, "b:Personal"],
      ["Archive.tar.gz", F1, null],
      ["No extension at all and a very long name that keeps going and going and going", F2, null],
      ["Contract (Lisbon office), signed copy, scan 2 of 3.pdf", F3, "b:Bookkeeper"],
      ["Notes 2026-12-23.md", F2, "b:Personal"],
      ["Roadmap.md", F1, "b:Manager"],
    ].forEach(([k, folder, by]) => (o[k] = { folder, ...doc(k.replace(/\.[a-z.]+$/i, ""), by) }));
    return o;
  },
  files() {
    let n = 0;
    const b = (t, x, o = {}) => ({ id: "k" + ++n, t, x, ...o });
    return {
      "Itinerary.md": {
        folder: "Lisbon",
        by: "b:Personal",
        blocks: [
          b("h1", "Lisbon, four days"),
          b("p", "May 14 to 17. Light bags, no rushing."),
          b("h2", "Thursday"),
          b("p", "Land before noon. Drop the bags in Alfama and have lunch nearby.", { role: "land" }),
          b("p", "Walk up to the viewpoint in Graça before sunset."),
          b("h2", "Friday"),
          b("p", "Belém in the morning, monastery first. Back along the river on foot.", {
            was: "Belém at 9, the market at 11, Gulbenkian at 2, Chiado at 5.",
          }),
          b("h2", "Saturday"),
          b("p", "Train to Sintra at 9:10. Palace tickets are booked for 11:00."),
          b("p", "Late lunch near the station, then the last quiet hour in the gardens.", { was: null }),
          b("h2", "Sunday"),
          b("p", "One museum, the Gulbenkian, and lunch in its garden.", {
            was: "Tile museum, Gulbenkian and the design museum before the flight.",
          }),
          b("h2", "Still to do"),
          b("todo", "Choose the flight", { role: "flight" }),
          b("todo", "Book a table for Friday"),
          b("todo", "Tell the neighbours about the plants", { done: true }),
        ],
      },
      "Packing list.md": {
        folder: "Lisbon",
        by: null,
        blocks: [
          b("h1", "Packing list"),
          b("todo", "Good shoes", { done: true }),
          b("todo", "A layer for the evenings"),
          b("todo", "Plug adapter"),
          b("todo", "Sunscreen"),
          b("p", ""),
        ],
      },
      "Budget.xlsx": {
        folder: "Lisbon",
        by: "b:Personal",
        cols: ["Item", "Nights", "Cost"],
        rows: [
          ["Flight", "", 400],
          ["Room in Alfama", 3, 354],
          ["Train to Sintra", "", 10],
          ["Palace tickets", "", 28],
          ["Gulbenkian", "", 14],
          ["Meals", "", 180],
          ["Trams and taxis", "", 45],
        ],
        was: {},
      },
      "Alfama walk.svg": { folder: "Lisbon", by: "b:Personal", image: WALK },
      "Receipts.pdf": { folder: "Taxes", by: null, blocks: [b("h1", "Receipts"), b("p", "Nothing written here yet.")] },
      "Notes.md": {
        folder: "",
        by: null,
        blocks: [b("h1", "Notes"), b("p", "Ask Marta about the restaurant with the blue door.")],
      },
    };
  },
  trip: () => [
    { me: "My Lisbon draft is too packed. Make it calmer, and find a flight that lands before noon." },
    {
      did: "Worked for 2 minutes",
      steps: [
        ["file-text", "Read your draft"],
        ["map", "Measured the walks between stops"],
        ["globe", "Compared 14 flights"],
        ["pen-line", "Rewrote two days"],
      ],
    },
    {
      t: "Two of the days had five stops each. I gave Belém its own morning, kept one museum on Sunday, and left the end of Saturday open.",
    },
    { files: ["Itinerary.md", "Budget.xlsx", "Alfama walk.svg"] },
    {
      t: "Two flights land before noon on Thursday. I would take the direct one: the other has a 55 minute connection.",
    },
    {
      pick: "flight",
      options: [
        ["9:40", "Direct", "2 h 50, carry-on included", 420],
        ["11:15", "One stop", "5 h 10, small bag only", 330],
      ],
    },
  ],
};
var WALK = `<svg viewBox="0 0 640 460" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Map of a walk in Alfama"><rect width="640" height="460" fill="#f1eee7"/><path d="M0 372C120 340 210 398 330 380S540 330 640 352V460H0z" fill="#bcd9ea"/><path d="M0 372C120 340 210 398 330 380S540 330 640 352" fill="none" stroke="#a3c8dd" stroke-width="2"/><g fill="#d6e4c8"><path d="M428 62q58-30 104 8t20 92q-46 36-98 8T428 62z"/><path d="M52 60q44-24 76 6t10 62q-40 26-74 2T52 60z"/></g><g fill="none" stroke="#fff" stroke-linecap="round" stroke-width="15"><path d="M-10 214C90 196 150 250 238 226S420 176 650 236"/><path d="M196-10C206 90 250 150 238 226S196 330 204 390"/><path d="M400-10C392 80 404 130 372 206S352 320 360 384"/><path d="M-10 312C100 290 180 312 260 300S470 270 650 300"/></g><g fill="none" stroke="#fff" stroke-linecap="round" stroke-width="7"><path d="M92 60C110 130 96 170 120 216M300 40C296 110 312 150 304 214M500 170C492 210 516 250 508 290M150 226C160 260 150 280 158 306M304 214C312 250 296 270 300 298M238 100C300 92 340 110 396 96"/></g><g fill="#e4dfd3"><path d="M262 118h30v26h-30zM318 122h44v30h-44zM120 100h46v38h-46zM30 236h52v30H30zM176 252h40v30h-40zM262 246h26v30h-26zM320 244h28v36h-28zM404 220h50v32h-50zM548 254h44v26h-44zM420 304h60v26h-60zM80 326h60v18H80zM262 318h70v28h-70z"/></g><path d="M158 306C152 270 150 250 160 230 190 236 214 232 238 226 262 214 284 216 304 214 330 196 360 206 372 206 388 160 396 130 396 96 420 84 440 90 470 104" fill="none" stroke="#2f8df5" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1 10"/><g font-family="Inter, system-ui" font-size="17" font-weight="600" fill="#33302a"><g fill="#2f8df5" stroke="#fff" stroke-width="3"><circle cx="158" cy="306" r="9"/><circle cx="304" cy="214" r="9"/><circle cx="470" cy="104" r="9"/></g><text x="176" y="334">Your room</text><text x="290" y="194" text-anchor="end">Lunch</text><text x="486" y="100">Viewpoint</text><text x="470" y="420" fill="#6f9db6" font-weight="500">Tagus</text></g></svg>`;
