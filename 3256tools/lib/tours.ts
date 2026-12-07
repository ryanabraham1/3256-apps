/**
 * The optional tutorials on /learn: a short guided walk through each area of the app.
 *
 * Each step opens `path` and points at the first visible element matching one of
 * `target` (CSS selectors, tried in order). Most targets are `data-tour="…"` hooks on
 * the real UI; a step whose target isn't on screen (empty data, a phone layout) just
 * shows its card in the middle, so a tour never gets stuck.
 *
 * Keep the words true to how the app works: when a page, button or flow a step
 * describes changes, change the step in the same PR (tests/tours.test.mjs checks
 * the shape, e2e/tutorials.test.mjs walks every tour signed in).
 */

export type TourStep = {
  /** The page this step is on (no query string). */
  path: string;
  /** Selectors for the thing to point at, first visible match wins. None: a card in the middle. */
  target?: string[];
  /** The heading this step sits under inside a longer tutorial (shown on /learn as its table of contents). */
  section?: string;
  title: string;
  body: string;
};

export type Tour = {
  id: string;
  /** The area it's grouped under on /learn. */
  area: string;
  title: string;
  blurb: string;
  /** For a tutorial with sections: a line about each one, by section name, for its table of contents. */
  sectionBlurbs?: Record<string, string>;
  steps: TourStep[];
};

export const TOUR_AREAS = ["Start here", "Batteries", "Fab stock", "Tracker", "Pit", "Work", "Robot logs"] as const;

const TABS = ['[data-tour="tabs"]'];

export const TOURS: Tour[] = [
  {
    id: "basics",
    area: "Start here",
    title: "Getting around",
    blurb: "The tools, where each one lives, and how to get back here.",
    steps: [
      {
        path: "/",
        target: ["h1"],
        title: "Team tools home",
        body: "Home shows one glance at every tool: what to work on next, which battery to grab, low stock and the tracker. Tap a card to jump in.",
      },
      {
        path: "/",
        target: ['nav[aria-label="App"]'],
        title: "Switch tools here",
        body: "Batteries, Fab stock, Tracker, Pit, Work and Robot logs. Each tool has its own tabs: along the top on a computer, in the bar at the bottom on a phone.",
      },
      {
        path: "/",
        target: ['a[aria-label="3256 Tools home"]'],
        title: "Back to home",
        body: "The 3256 logo always brings you back to this page.",
      },
      {
        path: "/",
        target: ['button[aria-label="Account menu"]'],
        title: "Tutorials any time",
        body: "Open the account menu and choose Tutorials. Each one is short and you can stop whenever you like: press End tutorial or Esc.",
      },
    ],
  },

  {
    id: "batteries",
    area: "Batteries",
    title: "Batteries",
    blurb: "Which battery to grab, logging use and charge, and match day.",
    steps: [
      {
        path: "/battery",
        target: ['[data-tour="battery-grab"]'],
        title: "Grab this one",
        body: "The healthiest Ready battery that's done resting after its charge. Press Use this battery when it goes in the robot, so everyone knows it's taken.",
      },
      {
        path: "/battery",
        target: ['[data-tour="battery-columns"]'],
        title: "Every battery, by state",
        body: "Ready, In robot, Charging and Needs attention. Tap a battery to move it, log usage or a charge, run a Beak check, flag an issue or add a note. Right-click one for the same actions.",
      },
      {
        path: "/battery",
        target: ['[data-tour="battery-comp-mode"]'],
        title: "Competition mode",
        body: "At an event, turn competition mode on. Use this battery becomes Pre-match check, so every battery is checked before it goes in.",
      },
      {
        path: "/battery",
        target: TABS,
        title: "The other battery tabs",
        body: "Log is everything that happened, with Export CSV. All batteries lists every pack, its tests and Add battery. Comp is match day, and Settings holds the thresholds.",
      },
    ],
  },

  {
    id: "stock",
    area: "Fab stock",
    title: "Fab stock",
    blurb: "What's on the rack, cutting from it, and the shopping list.",
    steps: [
      {
        path: "/stock",
        target: ['[data-tour="stock-rack"]'],
        title: "The rack",
        body: "Every material and how much of it we have. Low or out of stock shows here too. Tap a material to see each piece on the rack.",
      },
      {
        path: "/stock",
        target: ['[data-tour="stock-rack"] a[href^="/stock/"]'],
        title: "Cutting from a material",
        body: "On a material, type the length you need and it suggests the shortest piece that fits, so offcuts get used first. Log cut takes it off the rack.",
      },
      {
        path: "/stock",
        target: ['a[href="/stock/new"]'],
        title: "Add material",
        body: "New stock in the shop? Add the material once, then its pieces.",
      },
      {
        path: "/stock",
        target: TABS,
        title: "Shopping, Log, Pit kit, Setup",
        body: "Shopping is what to buy (the cut plan adds to it too). Log is what's been cut, and a cut logged by mistake can be undone there. Pit kit is what we pack for events.",
      },
    ],
  },

  {
    id: "fab-tracker",
    area: "Tracker",
    title: "Tracker",
    blurb: "The parts sheet, the board, the cut plan, the COTS BOM, and loading parts from Onshape.",
    sectionBlurbs: {
      "Machining & 3D print": "The team's parts sheet: adding parts, filling them in, and changing many at once.",
      Board: "Moving parts from CAD to finished, and what that does to stock.",
      "Cut plan": "Laying parts out on rack stock, DXFs for the machines, and Mark cut.",
      "COTS BOM": "What we buy instead of make: the buy list, prices and ordering.",
      "Onshape & machines": "Loading parts from CAD, and the machines the cut plan uses.",
    },
    steps: [
      {
        section: "Machining & 3D print",
        path: "/tracker",
        target: ['[data-tour="tracker-status"]'],
        title: "Where parts are",
        body: "Still to make is everything not finished. Needs info is parts missing details, Out of stock is parts with nothing on the rack that fits, and each status has its own chip.",
      },
      {
        section: "Machining & 3D print",
        path: "/tracker",
        target: ['[data-tour="tracker-filters"]'],
        title: "Filter and search",
        body: "Search names, notes and people. On a phone, open Filters to narrow the list by bot, subsystem or machine.",
      },
      {
        section: "Machining & 3D print",
        path: "/tracker",
        target: ['[data-tour="tracker-add"]', '[data-tour="tracker-tools"]'],
        title: "Add parts like the sheet",
        body: "Type a part name in the add row and press Enter (on a phone, open Import & more first). Fill in what's outlined. Paste a list of names to add them all, or paste rows copied from the team sheet to import them.",
      },
      {
        section: "Machining & 3D print",
        path: "/tracker",
        target: ['[aria-label="Pick every part shown"]', '[data-tour="tracker-table"]'],
        title: "Change many parts at once",
        body: "Tick the box on a row to pick it. Shift-click another box to pick everything in between. Open Actions in the picked-parts bar on a phone. You can set status, priority, subsystem, bot, machine or Fab DRI on all of them, or delete them after confirming.",
      },
      {
        section: "Machining & 3D print",
        path: "/tracker",
        target: ['[data-tour="tracker-actions"]', '[data-tour="tracker-tools"]'],
        title: "Import & more",
        body: "Open Import & more for these actions. Auto-match stock links parts to what's on the rack (parts you matched by hand are left alone). Subsystems edits the list, Import from sheet brings in rows, and Add part opens the full form.",
      },
      {
        section: "Machining & 3D print",
        path: "/tracker/print",
        target: ['[data-tour="tracker-actions"]', '[data-tour="tracker-tools"]'],
        title: "3D printing works the same",
        body: "Same table, with material instead of machine. The STL actions sit above the table (on a phone, under Import & more). Get STLs from Onshape saves each part's STL once, and Download selected zips the picked parts' STLs, named with how many to print.",
      },
      {
        section: "Board",
        path: "/tracker/board",
        target: ['[role="tablist"][aria-label="Board"]'],
        title: "Pick a board",
        body: "All machining, one kind of part (plate, tube, shaft…), or 3D printing. The numbers are how many parts are on each.",
      },
      {
        section: "Board",
        path: "/tracker/board",
        target: ['[data-tour="board-filters"]'],
        title: "Your parts",
        body: "Show one bot, or press Mine to see only the parts you're on.",
      },
      {
        section: "Board",
        path: "/tracker/board",
        target: ["[data-cols]"],
        title: "Move parts along",
        body: "Drag a card to the next column, or tap it and use Move to. Right-click a card for Open full page, Move to and Copy link. Moving a plate, tube or shaft part to Needs deburring or Finished takes its uncut stock off the rack.",
      },
      {
        section: "Board",
        path: "/tracker/board",
        target: ['[data-tour="board-plan"]'],
        title: "Then cut it",
        body: "Parts in the early columns and In progress are on the cut plan, laid out on the stock we have.",
      },
      {
        section: "Cut plan",
        path: "/tracker/plan",
        target: ['[data-tour="plan-scope"]'],
        title: "What to plan for",
        body: "Pick the designs and statuses to include. The totals say how many parts to cut, how many sheets or sticks come off the rack, what to buy and what our machines can't make. In progress parts stay here until they're marked cut.",
      },
      {
        section: "Cut plan",
        path: "/tracker/plan",
        target: ['[data-tour="plan-dxfs"]'],
        title: "Part DXFs by thickness",
        body: "One zip per plate thickness: every plate's contour and holes as their own DXF files, named with how many to cut.",
      },
      {
        section: "Cut plan",
        path: "/tracker/plan",
        target: ['[data-tour="plan-material"]'],
        title: "Laid out on real stock",
        body: "Each material is laid out on the pieces we have on the rack. If it's short, Add to shopping list puts what to buy on the list.",
      },
      {
        section: "Cut plan",
        path: "/tracker/plan",
        target: ['[data-tour~="plan-sheet-files"]'],
        title: "Files for the machine",
        body: "On a sheet, Download DXF is the whole sheet, each part as its own group. Download per part gives a contour DXF and a holes DXF for every part, in its place on the sheet. Mark in progress moves the parts to In progress with you as Fab DRI.",
      },
      {
        section: "Cut plan",
        path: "/tracker/plan",
        target: ['[data-tour~="plan-cut"]'],
        title: "Mark cut when it's done",
        body: "Press Mark cut and confirm. The stock comes off the rack, and parts with every copy cut move to Finished (Spares needed ones to Spares finished). Cut by mistake? Undo it from the stock log.",
      },
      {
        section: "COTS BOM",
        path: "/tracker/bom",
        target: ['[data-tour="bom-status"]'],
        title: "Where each part is",
        body: "Not here yet is everything still to buy or on order. Need to buy, Ordered and Have it each have their own chip.",
      },
      {
        section: "COTS BOM",
        path: "/tracker/bom",
        target: ['[data-tour="bom-controls"]'],
        title: "Find and add",
        body: "Filter by bot or subsystem, group by subsystem or see one list, and search names and vendors. Copy buy list copies what's still to buy.",
      },
      {
        section: "COTS BOM",
        path: "/tracker/bom",
        target: ['[data-tour="bom-totals"]'],
        title: "Prices and exports",
        body: "Find links & prices looks part numbers up at their vendors. Copy for Sheets pastes straight into Google Sheets, or Download CSV.",
      },
      {
        section: "COTS BOM",
        path: "/tracker/bom",
        target: ['input[aria-label^="Pick "]'],
        title: "Change many lines at once",
        body: "Tick lines to pick them; shift-click picks a run. The picked bar edits them together: Edit picked…, mark them ordered or here, set spares, move them to a subsystem, or delete them after asking.",
      },
      {
        section: "COTS BOM",
        path: "/tracker/bom",
        title: "Made, not bought?",
        body: "If a line is really something we make, pick We make this… in its menu to move it to the tracker.",
      },
      {
        section: "Onshape & machines",
        path: "/tracker/designs",
        target: ['[data-tour="designs-account"]'],
        title: "Your Onshape keys",
        body: "Everyone connects their own Onshape API keys (Read permission), so syncs and exports count against your own Onshape calls.",
      },
      {
        section: "Onshape & machines",
        path: "/tracker/designs",
        target: ['[data-tour="designs-add"]'],
        title: "Add a design",
        body: "Paste the robot's top assembly link from Onshape. Its parts load onto the tracker, and the bought ones go on the COTS BOM.",
      },
      {
        section: "Onshape & machines",
        path: "/tracker/designs",
        target: ['[data-tour="designs-sorting"]'],
        title: "How parts get sorted",
        body: "Parts whose names start with a part number (0201_…) or that are 3D printed go on the tracker. Motors, gears, bearings and bolts go on the BOM.",
      },
      {
        section: "Onshape & machines",
        path: "/tracker/machines",
        target: ['[data-tour="machines-list"]'],
        title: "Machines",
        body: "Each machine's bed size and limits. The cut plan and the design checks use these to say what we can make and on what.",
      },
      {
        section: "Onshape & machines",
        path: "/tracker/machines",
        target: ['[data-tour="machines-settings"]'],
        title: "Nesting settings",
        body: "The gap between nested parts and the sheet edge margin the cut plan keeps.",
      },
    ],
  },

  {
    id: "pit",
    area: "Pit",
    title: "Pit checklists",
    blurb: "Running checklists at events and logging problems.",
    steps: [
      {
        path: "/pit",
        target: ['[data-tour="pit-start"]'],
        title: "Start a checklist",
        body: "Pick Start of day, Pre-match, Post-match or End of day, add the match (like Q12), and start. Checklists in progress show under it.",
      },
      {
        path: "/pit",
        target: ['[data-tour="pit-problems"]'],
        title: "Open problems",
        body: "Something broke or looks off? + Log problem so the pit crew sees it and it gets fixed.",
      },
      {
        path: "/pit",
        target: TABS,
        title: "Problems, Review, Setup",
        body: "Problems is the full list. Review looks back over an event, and Setup holds the competitions and what's on each checklist.",
      },
    ],
  },

  {
    id: "work",
    area: "Work",
    title: "Work",
    blurb: "Tasks, projects and robot issues.",
    steps: [
      {
        path: "/work",
        target: [".work-tips", "main"],
        title: "Start here",
        body: "What you're assigned is at the top. Open a task and tap Done when it's finished, or I'm stuck so a lead sees it.",
      },
      {
        path: "/work",
        target: [".work-new-button", 'button[aria-label="Open navigation"]'],
        title: "New task",
        body: "New task sits in the sidebar (on a phone, in the Tasks heading or under Open navigation). You can also press C anywhere in Work.",
      },
      {
        path: "/work",
        target: ['button[aria-label="Open command menu"]'],
        title: "Search everything",
        body: "Find any task, project or page. Ctrl + K (⌘ K on a Mac) opens it from anywhere.",
      },
      {
        path: "/work",
        target: ['nav[aria-label="Work navigation"]', 'button[aria-label="Open navigation"]'],
        title: "Pages",
        body: "My work, Tasks, Projects, Robot issues and more. Robot issues is where to report something wrong with the robot. Press ? for the full guide and shortcuts.",
      },
    ],
  },

  {
    id: "logs",
    area: "Robot logs",
    title: "Robot logs",
    blurb: "Opening robot recordings and replaying them.",
    steps: [
      {
        path: "/logs",
        target: [".rl-heading-actions"],
        title: "Open a log",
        body: "Open a .wpilog from your computer (or drop it on the page). Connect Mayhem gives a laptop running Mayhem an upload token, so robot logs land in the team library on their own.",
      },
      {
        path: "/logs",
        target: ['[aria-label="Team recordings"]'],
        title: "Team library",
        body: "Every recording uploaded by the team, grouped by day. Click one to open it and replay its signals and current draw.",
      },
    ],
  },
];

export const tourById = (id: string) => TOURS.find((t) => t.id === id);

/** A tutorial's sections in order, each with the step it starts on. Empty when it has none. */
export type TourSection = { title: string; blurb?: string; step: number; steps: number };
export function tourSections(tour: Tour): TourSection[] {
  const out: TourSection[] = [];
  tour.steps.forEach((s, i) => {
    if (!s.section) return;
    const last = out[out.length - 1];
    if (last && last.title === s.section) last.steps += 1;
    else out.push({ title: s.section, blurb: tour.sectionBlurbs?.[s.section], step: i, steps: 1 });
  });
  return out;
}

/**
 * Tutorials that were merged into a longer one, by their old id: the tutorial they're
 * in now and the section they became. A browser that saved one of these (a tour in
 * progress, or how far it got) picks up at that section instead of losing it.
 */
export const MERGED_TOURS: Record<string, { id: string; section: string }> = {
  tracker: { id: "fab-tracker", section: "Machining & 3D print" },
  board: { id: "fab-tracker", section: "Board" },
  plan: { id: "fab-tracker", section: "Cut plan" },
  bom: { id: "fab-tracker", section: "COTS BOM" },
  onshape: { id: "fab-tracker", section: "Onshape & machines" },
};

/**
 * Where a tutorial id starts: the tutorial and the step to open. An old (merged) id
 * gives its new tutorial and the first step of the section it became.
 */
export function resolveTour(id: string): { tour: Tour; step: number; steps: number } | undefined {
  const tour = tourById(id);
  if (tour) return { tour, step: 0, steps: tour.steps.length };
  const merged = MERGED_TOURS[id];
  const into = merged && tourById(merged.id);
  if (!into) return undefined;
  const section = tourSections(into).find((x) => x.title === merged.section);
  return section ? { tour: into, step: section.step, steps: section.steps } : undefined;
}

/**
 * A saved step under any id (old or current) as a step in today's tutorial. Old steps
 * keep their place: step 2 of the old Board tutorial is step 2 of the Board section.
 */
export function resolveStep(id: string, step: number): { tour: Tour; step: number } | undefined {
  const r = resolveTour(id);
  if (!r) return undefined;
  return { tour: r.tour, step: r.step + Math.max(0, Math.min(step, r.steps - 1)) };
}

export type TourProgress = Record<string, { step: number; done: boolean }>;

/**
 * Saved progress with old (merged) ids folded into the tutorial they're in now. A
 * finished old tutorial counts as reaching the end of its section; the longer
 * tutorial is only done once it's finished itself. Ids nobody knows are dropped.
 */
export function migrateProgress(progress: TourProgress): TourProgress {
  const out: TourProgress = {};
  for (const [id, p] of Object.entries(progress)) {
    if (!p || typeof p.step !== "number") continue;
    const r = resolveTour(id);
    if (!r) continue;
    const legacy = r.tour.id !== id;
    const step = resolveStep(id, legacy && p.done ? r.steps - 1 : p.step)!.step;
    const was = out[r.tour.id];
    out[r.tour.id] = { step: Math.max(step, was?.step ?? 0), done: (was?.done ?? false) || (!legacy && !!p.done) };
  }
  return out;
}
