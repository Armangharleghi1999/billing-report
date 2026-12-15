---
version: 1
slug: "design-packs-index-html"
primary_target: "design-packs/index.html"
related_targets: ["design-packs/footpath.html","design-packs/departures.html","design-packs/catalogue.html","design-packs/pinkpaper.html","design-packs/banknote.html","design-packs/graphite.html"]
---

Scope: three mock design packs for a full redesign of the Pots budgeting app, web first (12 web screens per pack, light and night each). The chosen pack is later extended to the SwiftUI iPhone app and widget.
Mode: Operate.
Audience: one UK user; laptop sessions on web, daily glances on phone.
Job: see what's left per pot against month pace; confirm labels; read history; manage budgets, rules, uploads.
Constraints: every current feature kept, no new features; pots vocabulary kept; synthetic GBP sample data, labelled.
Open decisions: which pack wins; app name per pack is a suggestion only.

## Direction contract

### Pack A: Footpath (assigned, seed list position 4)
THESIS: The month is a walk across a survey map: each pot is a route and today is where you're standing. Refuses the pastel fintech card dashboard.
OWN-WORLD: Landranger-magenta sidebar, white survey-paper ground with faint blue 1 km grid, contour brown, water blue, woodland green, A-road red; Fira Sans and Fira Sans Condensed labels, italic blue for money in. Night: navigation map in deep blue-green with luminous contours.
STORY: The user sees what's left this month and which routes are ahead of the walker, opens a pot, confirms labels, reads history as terrain.
FIRST VIEWPORT: Sidebar left; total left this month as a large figure with the month route strip under it; pot routes stacked below, each with the day marker; refresh at top right.
FORM: Survey-map route strips. List position 4. seed:40ec72c2cfd52612
FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

### Pack B: Departures (Impeccable's pick, list position 1)
THESIS: Every pot is a service on a departures board; pace is whether it is running to time. Refuses the chart-first dashboard.
OWN-WORLD: Night is a black LED board with amber dot-matrix figures and white text; light is printed platform signage, white with black and a signal yellow band. Doto for board figures, Overpass for UI.
STORY: The user reads the board top to bottom, each pot's "calling at" line lists recent payments, then works through To review as arrivals.
FIRST VIEWPORT: Top bar with station-style clock and nav; the board fills the screen: pot, status, left, spent, pace; calling-at ticker under each row.
FORM: Departure board. List position 1. seed:40ec72c2cfd52612
FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

### Pack C: Catalogue (challenger brand-identity-canon-saville-catalog-sleeve, competitive)
THESIS: Every pot is a numbered catalogue entry, the month is a pulse plot of daily spending, and colour blocks code each pot. Refuses friendly rounded fintech.
OWN-WORLD: Matte black (night) or cool plot-paper white (light), hairline plot ink, five industrial colour blocks (grey, blue, yellow, red, white/black) as pot codes, tracked engraved caps in Archivo, wide Archivo for catalogue numbers.
STORY: The user reads the pulse, sees each pot's square-signal readout with the red day marker, decodes colours to names, confirms labels.
FIRST VIEWPORT: Narrow index rail; catalogue number for the month and amount left; stacked ridgeline of daily spending per pot owning the field; pot readouts below.
FORM: Catalogue sleeve with ridgeline plot. Challenger, seed:40ec72c2cfd52612
FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

Raises: from emission-line rail (declined): state carried by line form as well as colour (dashed pending, doubled upfront, struck over). From jet-age ticket wallet (declined): nothing disappears, it is stamped (confirmed, moved, removed taps). From vertical feed (declined): checked-every-time payments shown one at a time.

## Round 2 (user asked for 3 more packs; re-roll 1 of seed:40ec72c2cfd52612)

Every direction shown in round 1 is eliminated. New grounded list, by resonance:
1 Banknote, intaglio by day and under a UV lamp at night; 2 kitchen month-to-view wall planner; 3 supermarket till receipt;
4 cricket scoreboard and worm chart (run rate = pace); 5 pink financial paper, markets data pages (ASSIGNED, index 5);
6 lunar almanac (month as a moon cycle); 7 pantry jar shelf (the literal "pots", rut allowance).
Challenger verdicts: dark-first developer console COMPETITIVE (holds audience identification: the user builds and runs this
app, CLI device tokens included; not clearer than D) -> full alternate, Pack F. Declined: cassette j-card, labanotation score,
botanical folio, Crouwel grid specimen, Ikeda datamatics. Decision page skipped: the user delegated and asked for all three built.

### Pack D: Pink Paper (assigned, list position 5)
THESIS: Pots are reported like the markets page of a weekend financial paper: a headline chart of the month against pace and a prices table where every pot has a pace index, the day's move, and its month so far. Refuses the pastel fintech card dashboard.
OWN-WORLD: Salmon newsprint ground, warm black ink, claret only for over/negative, teal for money in, a chart palette of slate, moss, ochre, oxford blue, mauve. Newsreader (serif, optical sizes) for headlines and figures; IBM Plex Sans Condensed for tables and UI. Night: the evening edition, deep ink-blue paper with salmon headlines.
STORY: The user reads the headline (what's left, days to go), the chart (spending against pace), then the prices table; opens a pot, confirms labels, reads history as results tables and charts on one scale.
FIRST VIEWPORT: Masthead with wordmark, section nav and date line; headline figure and standfirst beside the pace chart; the pots prices table below.
FORM: Markets data page. List position 5. seed:40ec72c2cfd52612
RAISES: from labanotation (declined): every mark is drawn to exact scale, no rounding to cells. From botanical folio (declined): small multiples share one fixed scale so pots and months compare directly. From Ikeda datamatics (declined): state carried by form (triangles, weight, italics, dashes) never by colour alone. From cassette j-card (declined): the budget is a hard capacity; overflow visibly breaks the column. From Crouwel specimen (declined): one strict column grid, visible as column rules in every table.

### Pack E: Banknote (Impeccable's pick, list position 1)
THESIS: Each pot is printed like a note of its own colour; a guilloche rosette fills as the pot is spent and a notch marks how far through the month you are. By day cream security paper; at night the same notes under a UV lamp, where hidden inks glow. Risk: familiar money imagery could read as decoration; the rosette must stay a readable gauge.
OWN-WORLD: Cream security paper, intaglio ink-violet sidebar, denomination inks per pot (violet, blue, copper, olive-gold, slate), crimson for over, teal-green for money in; Bodoni Moda for figures and headings, Instrument Sans for UI, raw bank descriptions as tracked microtext. Night: UV black-violet with fluorescent inks.
FIRST VIEWPORT: Sidebar left; the month rosette with the total left, summary and actions; pot rows each with its rosette, left figure and status.
FORM: Guilloche rosette gauge. Grounded position 1. seed:40ec72c2cfd52612

### Pack F: Graphite (challenger digital-design-canon-dark-first-developer-console, competitive)
THESIS: A graphite working surface where each pot is a sprint burndown: what's left steps down day by day against the ideal line; panels stay put while you move between jobs; destructive actions stand alone.
OWN-WORLD: Graphite ground with hairline seams and one step of elevation; colour only for state (green on pace, amber ahead, red over, violet money in, blue for actions); Geist for UI, Geist Mono for figures, raw descriptions and ids. Light: paper-white panels, same seams, deeper accents.
FIRST VIEWPORT: Sidebar with nav and the pots list with state dots; main panel with the month burndown and figures; pots table with inline burndowns; persistent month panel on the right.
FORM: Burndown panels. Challenger, seed:40ec72c2cfd52612
FINISH (all three): unreviewed and undocumented is unfinished; the chosen pack ends with the finish review, the verdict, DESIGN.md.

## Round 3: Banknote chosen (14 Dec 2026), web feedback round 1

The user picked Pack E. Process: iterate the 14 web screens until the user is happy with every page, then build an extensive Banknote pack for web (desktop and phone browser) and the iPhone app and widget; then implementation. Feedback is not absolute; expect reversals.
Brand rules now in PRODUCT.md (Brand Commitments): simplicity and minimal text, one consistent palette, bars for progress and pies only for composition, sturdy figures, three platforms.
Applied in round 1: rosette gauges replaced by engraved bars everywhere (the rosette stays as the logo mark and as a faint guilloche ring around pies); Pots home is an Overview (figure, month bar, summary) above five vertical pot notes; Dashboard rebuilt around a by-pot stacked month chart, a pot drilldown (Total or Itemised, category chips) and the year's savings (income minus spending, as the current app computes "unspent"); Budgeting gains planned and actual pies; asked-every-time payments can split by percentage and save the split as a rule; categories can be deleted; rules say In and Out.
Open: app name (10 suggestions given); fonts on iPhone (Bodoni Moda + Instrument Sans bundled, or New York + SF Pro).

## Round 4: web signed off, final pack built (15 Dec 2026)

Web feedback round 2 applied: the month rosette is back on Pots beside the overview (pots keep bars); The year so far shows saved plus averages, months over budget, highest and lowest month; all data lines smooth; "In"/"Out" everywhere.
Decisions: name stays Pots; iPhone uses New York + SF Pro; phone browser and iPhone both in the pack; Budgeting pies stay planned and actual only.
Built: banknote-phone.html (20 screens, 393 pt, Safari chrome, frames grow to full page length), banknote-ios.html (16 screens: tab bar Pots / To review / Settings, sheets, swipe actions, Face ID lock, empty and error states, small and medium widgets light/dark/tinted, Lock Screen with the shortcut's notification and two proposed Lock Screen widgets), banknote-system.html (colour with contrast, type, space, marks, components, icons to SF Symbols, words, motion, SwiftUI). Index leads with the final pack.
Apple fonts for mocks live in design-packs/.local-fonts/ (git-ignored, never commit).
Next: user feedback on the final pack, then DESIGN.md from the kit, then implementation.

