// PROTOTYPE, throwaway. What: ask (waits on you), new (finished, unread), work, stop (failed), "" (read).
window.DATA = (() => {
  const b = (name, face, what, line, age) => ({ kind: "bot", id: "b:" + name, name, face, what, line, age });
  const s = (name, by, what, line, age) => ({ kind: "session", id: "s:" + name, name, by, what, line, age });
  const w = (name, o = {}) => ({ name, id: "w:" + name, ...o });
  const bots = [
    b("Manager", 17, "work", "Sorting out this week's launch", "now"),
    b("Personal", 2, "ask", "Which flight should I book?", "4m"),
    b("Research", 39, "", "Here is what I found on heat pumps", "1h"),
    b("Home server", 7, "", "Last night's backup is done", "8h"),
  ];
  const sessions = [
    s("Approve the release notes", "claude", "ask", "Can I publish these notes?", "2m"),
    s("Redesign the app layout", "claude", "work", "Trying three directions", "now"),
    s("Summarize this week's email", "codex", "work", "Reading 38 emails", "now"),
    s("Compare insurance quotes", "claude", "new", "Two of the five are worth a look", "26m"),
    s("Fix the checkout test", "codex", "stop", "Stopped, the test never started", "1h"),
    { ...s("Photo book for Grandma", "grok", "", "62 pictures chosen", "3h"), gone: "Grok 3" } /* its model was retired: read only (system.js) */,
    s("Draft reply to Marta", "claude", "", "Short and warm version ready", "5h"),
    s("Rename the photo folders", "opencode", "", "412 photos sorted", "1d"),
    s("Invoice template", "claude", "", "Saved in Documents", "2d"),
  ];
  const more = [
    "Payments migration",
    "Weekly menu and shopping list",
    "Translate the onboarding emails to Portuguese and French",
    "Q3 numbers for the board",
    "Tidy up the design tokens",
    "Why does the export take four minutes",
    "Interview questions for the support role",
    "Landing page copy",
    "Clean up old branches",
    "Birthday gift ideas",
    "Tax receipts 2026",
    "Accessibility pass on settings",
    "Rewrite the FAQ",
    "Podcast show notes",
    "Competitor pricing table",
    "Move the blog to the new site",
    "Contract review, second pass",
    "Meeting notes, Tuesday",
    "Garden watering schedule",
    "Customer interviews, themes",
    "Release checklist",
    "Icons for the menu bar",
    "Spanish lesson plan",
    "Read the lease",
    "Slides for the offsite",
  ];
  const busy = {
    bots: [
      ...bots.map((x) => (x.name === "Research" ? { ...x, what: "new" } : x)),
      b("Bookkeeper", 21, "ask", "Is this receipt personal or work?", "9m"),
      b("Translator", 1, "", "Portuguese is ready", "2h"),
      b("Customer support night shift", 38, "work", "Answering 12 messages", "now"),
      b("Gardener", 12, "", "Rain tomorrow, no watering", "6h"),
      b("Scribe", 40, "", "Notes are filed", "1d"),
      b("Tester", 5, "stop", "Stopped, no connection", "3h"),
      b("Curator", 29, "", "Nine new saves", "2d"),
    ],
    sessions: [
      sessions[0],
      s(
        "Send the contract to the Lisbon office before the deadline on Friday",
        "codex",
        "ask",
        "It needs a signature. Send it anyway?",
        "6m",
      ),
      s("Publish the job post", "claude", "ask", "Salary range in or out?", "11m"),
      ...sessions.slice(1),
      ...more.map((n, i) =>
        s(
          n,
          ["claude", "codex", "grok", "opencode"][i % 4],
          i === 2 ? "work" : i === 5 ? "new" : "",
          "",
          i < 6 ? `${i + 3}d` : `${Math.ceil(i / 6)}w`,
        ),
      ),
    ],
  };
  const spaces = [
    w("Home", { home: true }),
    w("Crew", { mark: "crew" }),
    w("Furry", { what: "ask" }),
    w("Cuddles"),
    w("Notes"),
    w("House"),
  ];
  const many = [
    ...spaces,
    w("Storefront API"),
    w("Lisbon trip"),
    w("Acme brand", { what: "ask" }),
    w("Recipes"),
    w("Blog"),
    w("Docs site"),
    w("Interviews 2026"),
    w("Taxes", { what: "ask" }),
    w("Podcast"),
    w("Moving to the new office in Porto Alegre"),
    w("Band"),
    w("日本 旅行"),
  ];
  /* stress: busy made hostile. Ids stay the same as busy so tabs and runs keep working; only names and lines grow. */
  const URL1 = "https://example.com/reports/2026/q4/weekly-summary-with-a-very-long-unbroken-address/section/annual-planning-and-budget-review-for-all-teams/attachment-0001-final-v7-reviewed.pdf?utm_source=newsletter&utm_medium=email&utm_campaign=year_end_roundup_2026_with_extra_tracking_parameters_that_never_end";
  const LONG = {
    "b:Manager": "Manager of the whole launch, the budget and every other thing that comes up",
    "b:Personal": "Personal assistant for flights, hotels and 家族との旅行の計画",
    "b:Research": "🔬 Research on heat pumps, insulation and other things nobody asked about",
    "b:Home server": "Home server watcher in the basement behind the washing machine",
    "b:Bookkeeper": "帳簿係 (Bookkeeper) for receipts, invoices and 領収書",
    "b:Translator": "Translator Português ↔ Français ↔ 日本語",
    "b:Customer support night shift": "Customer support night shift for the Lisbon and São Paulo offices",
    "b:Gardener": "🌱 Gardener",
    "b:Scribe": "Scribe",
    "b:Tester": "Tester of everything that has a button, a link or a form field",
    "b:Curator": "Curator of saved links, 保存したリンク and other bookmarks",
  };
  const lineLong = "Here is what I found after reading all 38 emails, the three attachments and the long thread with the Lisbon office about the signature, the deadline and the revised contract terms";
  const jp = ["週次レポートの下書きと関係者への共有", "来月の出張のホテルと航空券を比較する", "請求書テンプレートの更新と確認"];
  const extra = [
    "🚀 Launch plan for the spring campaign across all regions and channels",
    "🧾 Receipts 2026 for the accountant, sorted by month and by vendor",
    "Ünïcödé ñames & symbols <b>not bold</b> \"quotes\" & ampersands",
    "A_single_very_long_name_without_any_spaces_at_all_to_see_where_it_breaks_in_every_surface_that_shows_it",
    ...jp,
    "Reply to the long email thread that nobody wants to read but everyone has to answer by Friday",
    "Plan the offsite: venue, travel, food, budget, agenda, dietary needs and accessibility",
  ];
  const stress = (() => {
    const bots = busy.bots.map((x, i) => ({
      ...x,
      name: LONG[x.id] ?? x.name,
      line: i % 3 === 0 ? lineLong : x.line,
    }));
    bots.push(b("Pixel", 5, "", "", "3d"), b("Ω", 12, "work", "Computing", "now"), b("週次レポート担当のボット", 29, "new", "下書きができました", "20m"));
    const base = busy.sessions.map((x, i) => ({
      ...x,
      name: i % 4 === 1 ? x.name + ", and then follow up with everyone who has not answered after the first reminder" : x.name,
      line: i % 5 === 2 && x.line ? lineLong : x.line,
    }));
    const more2 = extra.map((n, i) => s(n, ["claude", "codex", "grok", "opencode"][i % 4], ["", "work", "ask", "new", "stop"][i % 5], i % 3 === 0 ? lineLong : "", `${i + 1}d`));
    const sessions = [...base, ...more2];
    const first = sessions.find((x) => x.id === "s:Approve the release notes");
    if (first) first.msgs = [
      { me: "Please check " + URL1 + " and tell me whether the notes are ready, " + "very ".repeat(60) + "ready." },
      { t: "I read " + URL1 + " twice. Here is the short version: " + "it is long, ".repeat(40) + "but fine. Also: 週次レポートの下書きと関係者への共有をお願いします。🚀🧾" },
      { t: "Averyveryverylongwordwithoutanyspacesatalltoseehowthebubbleandthecolumnbehavewhenthereisnowheretobreak_" + "x".repeat(120) },
      { ask: "Can I publish these notes to all 12,000 subscribers, the press list and the partner channel before Friday's board meeting?", answers: ["Yes, go ahead and publish to everyone", "Not yet"] },
    ];
    return sessions.length ? { bots, sessions } : busy;
  })();
  const spacesLong = [
    ...many.slice(0, 6),
    ...many.slice(6),
    w("🚀 Launch plan 2027 for the whole company, every team and every region", { what: "ask" }),
    w("週次レポートの下書きと関係者への共有"),
    w("A_workspace_name_without_a_single_space_in_it_to_see_where_it_wraps_or_clips"),
    w("Z"),
  ];
  const stressSpaces = spacesLong.map((x) =>
    x.name === "Cuddles" ? { ...x, name: "Cuddles, Furry and the whole pack of the extended family" } : x.name === "Notes" ? { ...x, name: "📝 Notes" } : x,
  );
  /* Who is in each of the other workspaces, and how they are: chat.js gives each one its talk, by name. [name, face, what, line] and [name, by, what, line].
     Only the workspaces that wait for you have a chat that waits. */
  const WS = {
    Home: [[["Errands", 33, "", "Parcel slot booked for Friday"], ["Planner", 21, "", "Nothing clashes this week"]], [["Plan Sunday lunch for eight", "claude", "new", "Menu and shopping list ready"], ["Renew the passport", "codex", "", "Appointment on 14 January"], ["Return the blue jacket", "claude", "", "Label is in your mail"], ["Call the dentist back", "grok", "", "Booked for Monday at 10:00"]]],
    Furry: [[["Walker", 12, "", "Walked 4.2 km today"]], [["Vet visit for Furry", "claude", "ask", "Tuesday at 9:00 or Thursday at 17:00?"], ["Find a dog sitter for August", "codex", "new", "Three sitters answered"], ["Switch to the grain-free food", "claude", "", "Two week plan is ready"], ["Furry's vaccine card", "grok", "", "Next shot is due in March"]]],
    Cuddles: [[["Feeder", 38, "", "Breakfast at 7:00, all eaten"]], [["Cat tree that fits by the window", "claude", "", "Two fit, both under €90"], ["Why Cuddles skips breakfast", "codex", "", "Probably the new bowl"], ["Cat flap that reads her chip", "claude", "", "Arrives Thursday"]]],
    Notes: [[["Librarian", 40, "", "Filed 6 new notes"]], [["Clean up my notes", "claude", "", "Merged 31 notes into 9"], ["Book list from my notes", "grok", "", "14 books, 3 started"], ["Ideas for the garden, sorted", "codex", "", "Sorted by season"]]],
    House: [[["Caretaker", 7, "", "Boiler service is due in May"]], [["Quotes for the new roof", "claude", "new", "Two of three are complete"], ["Bathroom tiles", "codex", "", "Samples ordered"], ["Fix the dripping tap", "claude", "", "It needs a 1/2 inch washer"], ["Electricity bill went up", "grok", "", "The water heater runs at night"]]],
    "Storefront API": [[["Deploy", 5, "", "v3.8.1 is live"]], [["Rate limits for the public API", "codex", "work", "Load testing at 500 requests a second"], ["Upgrade to Node 24", "claude", "", "Runs on Node 24"], ["Webhook retries", "codex", "", "Retries back off up to an hour"], ["OpenAPI docs for orders", "claude", "", "Docs for 14 endpoints"]]],
    "Lisbon trip": [[["Guide", 29, "", "Sunset at 17:32 on Friday"]], [["Restaurants near the hotel", "claude", "", "Six places, two need booking"], ["Tram 28 or a tuk-tuk", "grok", "", "Tram, before 9:00"], ["Day trip to Sintra", "claude", "new", "Train at 9:11 from Rossio"], ["Pack for rain", "codex", "", "Rain on Saturday"]]],
    "Acme brand": [[["Designer", 33, "", "Banners are exported"]], [["Logo on dark backgrounds", "claude", "ask", "Use the white logo on navy?"], ["Brand colors for print", "codex", "", "CMYK for all six colors"], ["Tone of voice guide", "claude", "", "Four page draft"], ["Social banners", "grok", "", "12 sizes exported"]]],
    Recipes: [[["Pantry", 21, "", "Out of rice and eggs"]], [["Vegetarian dinners for the week", "claude", "", "Five dinners, 40 minutes or less"], ["Grandma's lemon cake, written down", "grok", "", "Written down with her notes"], ["Use up the pumpkin", "codex", "", "Soup and a curry"], ["Sourdough schedule", "claude", "", "Feed it at 8:00 and 20:00"]]],
    Blog: [[["Editor", 40, "", "Two posts to review"]], [["Newsletter for December", "claude", "work", "Writing the intro"], ["Post about the move to Porto", "claude", "", "Draft is ready"], ["Fix the broken links", "codex", "", "Fixed 23 links"], ["Better titles for old posts", "grok", "", "New titles for 12 posts"]]],
    "Docs site": [[["Docs checker", 5, "", "No broken links today"]], [["Screenshots for 2.4", "codex", "work", "Taking 28 screenshots"], ["Getting started, rewritten", "claude", "new", "Down from 9 steps to 4"], ["Search on the docs site", "codex", "", "Search is on"], ["Dead pages", "claude", "", "11 pages nobody opens"]]],
    "Interviews 2026": [[["Recruiter", 12, "", "Two new applicants today"]], [["Questions for the designer role", "claude", "", "Ten questions"], ["Schedule the second round", "codex", "new", "All four are booked"], ["Notes from Tuesday's interviews", "claude", "", "Both are a yes"], ["Offer letter for Pedro", "grok", "", "Ready to send"]]],
    Taxes: [[["Ledger", 21, "", "€1,240 to claim so far"]], [["Receipts for 2026", "claude", "ask", "Claim the Porto train as work?"], ["Donations to claim", "codex", "", "€320 from 4 charities"], ["Questions for the accountant", "claude", "", "Five questions"], ["Last year's return", "grok", "", "Saved as PDF"]]],
    Podcast: [[["Producer", 38, "", "Episode 42 is out"]], [["Cut the long pause in episode 41", "codex", "work", "Cleaning the audio"], ["Show notes for episode 42", "claude", "", "Published"], ["Guests for spring", "grok", "", "Eight names"], ["Transcript for episode 40", "claude", "", "Transcript is up"]]],
    "Moving to the new office in Porto Alegre": [[["Office manager", 33, "", "Keys are ready on the 13th"]], [["Book the movers", "claude", "new", "Movers booked for the 14th"], ["Internet at the new office", "codex", "", "Fiber on the 12th"], ["Desk plan for the new floor", "claude", "", "Plan for 24 desks"], ["Change the address everywhere", "grok", "", "The address is changed everywhere"]]],
    Band: [[["Roadie", 12, "", "Van is booked"]], [["Set list for Saturday", "claude", "", "14 songs, 52 minutes"], ["Chords for the new song", "grok", "", "Written out in G"], ["Rehearsal room for January", "codex", "", "Tuesdays at 20:00"], ["Poster for the gig", "claude", "new", "Two versions to pick from"]]],
    "日本 旅行": [[["Interpreter", 1, "", "Menus read in 2 seconds"]], [["Ryokan in Hakone", "claude", "", "Two with a private bath"], ["Rail pass or single tickets", "codex", "", "Single tickets, €84 less"], ["Phrases for the trip", "claude", "", "20 phrases with sounds"], ["Kyoto in three days", "grok", "new", "Three days, on foot"]]],
  };
  const small = (i, sp) => {
    const own = sp && WS[sp.id.slice(2)];
    if (own)
      return {
        bots: own[0].map(([n, f, what, line], k) => b(n, f, what, line, ["1h", "5h", "1d"][k % 3])),
        sessions: own[1].map(([n, by, what, line], k) => s(n, by, what, line, what === "work" ? "now" : ["12m", "2h", "1d", "3d"][k % 4])),
      };
    return smallOld(i);
  };
  const smallOld = (i) => ({
    bots: [bots[(i + 1) % 4], bots[(i + 2) % 4]].map((x, k) => ({
      ...x,
      what: "",
      line: x.line,
      face: [21, 12, 5, 33, 38, 40][(i + k * 2) % 6],
    })),
    sessions: more
      .slice(i % 12, (i % 12) + 4)
      .map((n, k) =>
        s(
          n,
          ["claude", "codex", "grok"][k % 3],
          k === 0 && i % 2 ? "ask" : "",
          k === 0 && i % 2 ? "One question before I go on" : "",
          `${k + 1}h`,
        ),
      ),
  });
  return {
    usual: { spaces, bots, sessions },
    busy: { spaces: many, ...busy },
    stress: { spaces: stressSpaces, ...stress },
    new: { spaces: [w("Home", { home: true }), w("Crew", { mark: "crew" })], bots: [], sessions: [] },
    small,
  };
})();
