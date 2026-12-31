# Changelog

## Unreleased

- **Live buses for the iPhone app, on top of the proxy that is live now** (#76): the `google` function in this repository is now the deployed one (version 11), so releasing it from here no longer drops the apps' search, routes, Gemini and photo-ticket routes, sign-in or spending limits. The only change to it is `POST /mta/bus-arrivals`. Not deployed yet.
  - **Where each bus is:** besides its times, the reply has each bus's position, bearing, vehicle, direction, progress and report time, under Bus Time's own names. Stops away is there again (Bus Time had moved it), and Select Bus lines work as `M15-SBS`.
  - **Fair shares:** one network gets only a part of the calls to Bus Time allowed a minute (a quarter, unless `GOOGLE_BUS_IP_PER_MINUTE` says otherwise). The daily allowances stay. No database change is needed.
  - **When Bus Time fails,** the same stop and line isn't asked for again for 10 seconds, and the log says why (status code and kind only). A reply that quotes the server's MTA key, URL-encoded any number of times, is refused.
  - The contract and a recorded M15 reply are in `docs/google-proxy.md`. A test checks that every live route still answers.
- **Fixes from the review of the map stack** (#74):
  - **Transit comes back by itself:** if the list of cities can't be fetched, it is asked for again after half a minute, however much the map is moved meanwhile. Moving it used to cancel that until Transit was switched off and on.
  - **No gaps in transit:** a city whose lines haven't loaded keeps the map's own rails and stations, and one with no ferries of its own keeps the map's ferries.
  - **New York cameras named by a block stand on that block,** halfway between its two corners. They stood at the nearest point the city drew the street with, which could be a corner or another street of a like name. 13 cameras moved, one by about 135 m.
  - **A looked-up New York corner is used only for its own tickets,** not for every street that begins with the same letters.
  - **New Orleans' 49 streetcar is RTA's blue,** as in its GTFS, not a mapper's purple.
  - **A data rebuild goes on without an answer:** with the countries' outlines or the MTA's stations missing, the cameras or New York stay as published, the rest is built, and it ends with 2.
- **Cleaner floor plans, better opening floors, more cameras** (#72):
  - **Street names and house numbers no longer cross a floor plan:** at the Oculus, Grand Central, Penn Station, airports and every other plan, names stop at the building and carry on around it, by day, at night and on satellite. House numbers and the names of water around the building stay too. A number no longer lingers on the plan when more of it loads while the map is still.
  - **Airports open on their gates and malls among their shops,** as in Apple Maps: JFK Terminal 4 on 3, LaGuardia Terminal B on AL, Newark Terminal A on L2, Tysons Corner and Les 4 Temps on 1. A car park is never a mall's opening floor.
  - **A terminal keeps its floor when its neighbour changes:** where two terminals share an opening floor, one opening on its gates, or switched by hand, no longer leaves the other blank, and the shared floor is drawn only in the terminal that is on it. A terminal opens on its gates even where it shares them with one neighbour and its ground floor with another.
  - **Official tram colours:** Milan's from ATM's own map, whatever a mapper tags, Amsterdam's 16 lines each in its colour from GVB's, Helsinki's from HSL's. Warsaw's is still a volunteer's, as its operator's site can't be read.
  - **Trains and ferries in their own colours:** Chicago's water taxis, Copenhagen's harbour buses, Vancouver's SeaBus, the Woolwich Ferry, Dublin's Commuter trains, Istanbul's Marmaray, and JR Central and Hanshin in Japan. New York's, San Francisco Bay's, Boston's and Lisbon's already were.
  - **Speed and red-light cameras** from the cities' own lists: Toronto, Calgary and Canberra are new; Chicago, Washington DC and Edmonton are refreshed. A camera site that watches two ways says so. Edmonton's no longer give a speed limit, as they only watch the lights.
  - **One camera, one pin:** a red-light camera a city lists no longer has OpenStreetMap's speed camera beside it: 43 in Calgary, 13 in Edmonton, 18 in Washington DC, Canberra and Toronto.
  - **Camera cards** give the day their own source was read, not OpenStreetMap's for all. That day comes from a record in git (`scripts/camera-lists.json`) with each list's address and fingerprint, which a rebuild checks. Canberra's name and link the dataset and its CC BY 4.0 licence, and say Kova modified it.
  - **Rail, tram and ferry data for all 74 cities is new, and checked by rule on every test run, as the bus routes are.** Every station has to stand within 500 m of a line, with no exceptions. Ferries from Hong Kong to Macau, from Barcelona to the islands and the like are gone, and stations drawn twice (all of Staten Island's, and some in 21 other cities) are one.
- **Closer to Apple Maps, and more of the world** (#70):
  - **Stations and malls indoors read at a glance:** white halls, a breath of colour in each shop, café and pharmacy by day, tracks and platforms on slate plates, quiet names for halls and passages. Below the street, the streets fade back. Any floor you pick clears the building off it.
  - **51 more floor plans, 91 in all:** Grand Central down to its B4 platforms, the Oculus, Atlantic Terminal, Jamaica, Denver, three more Paris stations, Lyon, Warsaw, Vienna and Lisbon, and malls from Las Vegas to Jewel Changi.
  - **33 more transit cities, 74 in all,** each with its bus routes: Phoenix, Salt Lake City, St. Louis, Charlotte, Sacramento, Austin, New Orleans, Honolulu, Buffalo, Detroit, Calgary, Edmonton, Ottawa, Lisbon, Copenhagen, Zurich, Hamburg, Prague, Budapest, Warsaw, Brussels, Manchester, Lyon, Istanbul, Oslo, Helsinki, Dublin, Melbourne, São Paulo, Santiago, Taipei, Bangkok and Kuala Lumpur.
  - **One station, one dot:** Madrid's and Sydney's stations were split by platform ("Atocha - Vía 7"). Ships abroad, cruises and lines still being built are left out.
  - **Lines first:** bus routes stay faint until you are close, line bullets keep their edge on pale streets, and stations, names and badges fade in.
  - **Official colours** for Atlanta's streetcar, Dubai's tram and Palm Monorail (from the operators' own maps), Ottawa's O-Train, and New Orleans' and Prague's trams. `docs/TRANSIT.md` says why Milan's and Amsterdam's still aren't the operator's.
  - **New York's ticket cameras:** 2,024 speed and 581 red-light corners, from 1,994 and 565. 22 entries are still left out, from 73. Where two streets meet twice, the ticket's direction decides, or the pin stands halfway when the two are close; 11 corners were looked up by hand (`scripts/nyc-places.json`). All of these say "closest match".
  - **Camera cards** have the pin's badge and the limit as a road sign: a plate in the United States and Canada, a red ring elsewhere. Live cameras are named by their corner, with a Live mark that says when the picture is paused.
- **Polish and steadier tests** (#68):
  - **The Layers menu no longer closes by itself** when it is opened just as a place's panel closes: its button now stays put instead of sliding out from under the pointer.
  - **New York's ticket cameras are more careful:** where two streets meet at two places, the corner is left out (about 40); a pin read from a misspelt ticket says "closest match"; a speed limit shows only where the city's records agree. A rebuild gives the same pins every time, and one corner no longer gets two pins. 1,994 speed and 565 red-light corners, from 2,029 and 608.
  - **Penn Station's B1:** each floor we worked out now rests on the station's deeds and is checked on every build. Two shop names are spelt right.
  - **Ferry and tram colours** say whose they are. Toronto's ferries are plain again, as their blue had no operator behind it.
- **Map gaps** (#66):
  - **Bus routes stand out from the subway:** teal dashes on a pale band with square route plates, under solid rail lines and their round bullets, by day and night.
  - **Penn Station's B1** has the NJ Transit concourse, its shops and food, ticket office and machines, and the lifts to Tracks 1 to 10. Floors for 20 of them are our reading (`scripts/venue-floors.json`); the shops are pins, as nobody has mapped their walls.
  - **Tram and ferry colours:** Milan's, Amsterdam's, Dubai's and Atlanta's trams, and ferries in New York, San Francisco Bay, Seattle, Vancouver, Toronto and Sydney. Very dark lines get a pale edge at night.
  - **New York's ticket cameras:** 2,029 speed and 608 red-light corners, from 1,954 and 574. 20 corners in the tickets are still not found, from 153. Tickets that name a block stand mid-block, and say so.
  - **Fresh data:** Paris's and Chicago's transit and every camera in the world, by `npm run data:rebuild`, which now passes over map servers with an old copy.

- **Map follow-ups** (#61, #62, #63):
  - **New York's cameras at city zoom:** 1,954 speed and 574 red-light camera corners, read from the city's tickets, where there were 82 cameras mapped by hand. The live traffic cameras show from the same zoom as the rest, in teal, instead of only on a street.
  - **Bus routes** in all 41 transit cities, a thin line under the rail lines with the route numbers along it.
  - **Line colours:** Houston joins with METRORail's Red, Green and Purple. Official colours for Toronto's and Seattle's streetcars, Virginia Railway Express, NJ Transit's Meadowlands, Caltrain and British train companies. Long-distance trains and a line not open yet are gone.
  - **Penn Station** has its platforms, tracks, subway platforms, lifts and street entrances, down to B3. So have the other stations with a plan where they are mapped.
  - **Stadiums:** plans for The O2, KFC Yum! Center, State Farm Center, Gies Memorial Stadium, MAPEI Stadium and IG Arena.
  - **Newark's gates are on "M", the Mezzanine,** as the airport's own map says, not "L2M".
  - **Tower:** `map_cameras` turns the camera layer off; `toll_traffic_cameras` turns off New York's live cameras and toll points, as in the apps.
  - `npm run data:rebuild` fetches and rebuilds all of this data.
- **Cameras on the map, worldwide** (#57): speed, red-light, average-speed and other enforcement cameras as you look around, and New York's live traffic cameras. Dots, then pins, then posted limits as you zoom; a tap says the kind, street, limit and the way it faces. From OpenStreetMap and the lists of Chicago, Washington DC and Edmonton. Left out in countries that forbid marking them. "Cameras" in Layers turns it off. See `docs/CAMERAS.md`.
- **Transit in each line's own colours** (#58): subways, commuter rail, light rail, trams and ferries side by side, with line badges at every station. New York (MTA, LIRR, Metro-North, NJ Transit, PATH, ferries) and 39 more cities worldwide, London and Tokyo to Chicago and Sydney; everywhere else, rails, stations and ferries by kind. Entrances and bus stops as you zoom in. Tap a station for its lines. The choice is remembered. See `docs/TRANSIT.md`.
- **Stations, malls and hubs indoors look like the airports** (#59): the same colours, badges, names and flat base map, by day and night, instead of beige boxes and emoji. Major stations abroad now have plans too (Berlin, Zürich, Paris, London and more). Floors are the venue's own: no more office floors in Penn Station's list, no "B0.5" ramps. Tap a place on the plan for its card.
- **One style of floor name per building:** Newark Terminals B and C are L4, L3, M, L2, L1 and A is L3, L2, L1, where C listed 4, 3, L2, 2, 1. Everywhere, a bare "M" says which floor it is over unless the airport names it just that, and "-1" is "B1" unless the building has a floor 0.
- **Airports indoors look and work like Apple Maps at night,** in the iPhone app's colours (kova-maps-ios #137):
  - **Plan:** slate rooms set into lighter concourses on a navy apron, thin pale lines between rooms and round each terminal, muted purple restrooms, darker staff rooms. Around them, grey roads with soft edges and slate buildings, in place of near-black outlines and strips; the walkways inside jet bridges go. Checkpoints are dusty rose; they were hidden under the concourse they stand in. By day the plan stays pale grey, with purple restrooms.
  - **Labels:** larger mustard gate plates with brown codes, which step aside for each other rather than hide one; larger badges, and glyphs of their own for bars, lounges, coffee, books and men's and women's restrooms; larger bold white names with a tight dark edge; "Security Checkpoint" with a hand. Small coloured dots mark places before their badges fit. The map's own station and airport names go while a plan shows.
  - **Controls:** one column of translucent glass at the right edge, everywhere on the map: location, zoom, 3D, compass, then the floor button, all one width. It replaces the buttons at the bottom right. "Browse JFK" is at the bottom centre in the same glass. The compass shows while floors are offered or the map is turned; pressing it faces north.
  - **"Look Inside":** further out, each terminal's name with this cue; a tap flies in.
  - **Floors by their signs:** LaGuardia Terminal B's gates are on "AL" where Mapbox says 2. A floor with OpenStreetMap's `level:ref` goes by it in the floor button, its list, Browse and cards: "3A", not "3.5". Signs that count differently from OpenStreetMap are used only when every floor has one.
- **NYC airports indoors (JFK, LaGuardia, Newark), matching iPhone:**
  - **Browse covers the whole airport:** every terminal's gates, food, shops, lounges and restrooms, plus the AirTrain, buses, taxis and parking. It starts with the terminal on screen, filters by terminal and kind, and finds "coffee t4". The data is OpenStreetMap's from December 22, 2026; places with no mapped floor are listed without one.
  - **Smoother floors:** plans fade in as you zoom, floors crossfade, and the floor button opens into a column that names each floor ("Level 2 · Gates Level"). It shows only while a plan can be seen, and each terminal keeps the floor you chose.
  - **Clearer plans:** yellow gate signs, icons for food, shops, security and restrooms that appear as you zoom, and 3D buildings no longer cover the plan. Unnamed restrooms, lifts, escalators and stairs can be tapped; they and gates are never looked up at Google.
  - LaGuardia and Newark reach far enough to include every terminal, and Browse no longer switches off at an airport's edge.
  - **Fixed after running it on real Mapbox tiles:**
    - A gate or shop picked in Browse opens the floor Mapbox draws it on, found by the plan's own label. Newark's "M" and LaGuardia's "3A" no longer count as floors 2 and 3, and gates OpenStreetMap has no floor for (all of LaGuardia's) open on theirs.
    - A floor you pick stays as you pan: the terminals it connects to keep it too, instead of dropping to their first floor when you reach them.
    - Checkpoints and baggage claim halls are on the plan and in Browse. Lounges, check-in, taxis, shuttles, baggage offices, ATMs and first aid have their own badges and groups; they were all trains or grey dots.
    - The map's own place names, which are every floor's at once, go while a plan shows, and come back in the streets beside an airport, as do 3D buildings.
    - A place tapped under its card, or at the edge, glides clear of it with the zoom kept. Checkpoints, ATMs, carousels and check-in desks join gates and restrooms in opening a plain card with no Google lookup.
    - All of a terminal's floors fit the open list on a phone, and the Mapbox logo is no longer covered by Browse or a card.
    - Taxi lines, pick-up curbs, stops and parking picked in Browse open a plain card with no Google lookup, as they do when tapped on the map.
    - Gates, ATMs and the like stay free of Google lookups when shared as a link or saved, under any name you give them.
    - A pick whose flight you stop is given up, so its floor no longer appears later. Its marker stands where the plan draws the place.
    - A place picked in Browse while a card is open lands in the part of the map you can see, not behind the card.
    - Beside an open card, the directory narrows to fit a small window instead of running off it.
    - Turning a phone, or resizing the window, while the app loads no longer leaves the map small in the corner.
    - On a very short landscape phone (640 by 320), a tapped place no longer ends up slightly under its card.
  - LaGuardia Terminal B's floor 3A looks blank away from its southeast end: the only places Mapbox has there are a bar, stairs and a ramp. `docs/INDOOR.md` has the counts.
  - Sources, rebuild steps and known gaps: `docs/INDOOR.md`.
- **Cameras, traffic and venue places collect more:**
  - Speed cameras whose `enforcement` holds several values (`maxspeed;traffic_signals`) were dropped; the first known value now decides the kind. Toll gantries drawn as ways are fetched and shown at their centre.
  - Each Overpass server now gets 30 s, longer than the query's own 25 s timeout. Before, dense city blocks were cut off at 15 s on every mirror in turn and showed no cameras or signals.
  - NYC DOT traffic cameras (Edge Function and client) keep cameras whose ids or coordinates arrive as numbers or numeric strings, list each id once, and the client's request times out after 15 s instead of hanging.
  - The venues list is read from Supabase in a stable order, advancing by the rows each answer actually held until the exact total (`Prefer: count=exact` / `Content-Range`) is reached, so venues past PostgREST's row cap (whatever it is set to) are no longer missing. A failed or short page, or hitting the 50,000-row safety limit, keeps the last complete list and leaves the cache untouched.
  - Venue Browse de-duplicates places spatially: one name within 60 m is one place (the same point repeated across tiles), farther apart each branch is listed (a Starbucks in each terminal). Each place is keyed by name and position (~10 m), so a tile shift between branches always updates the list. Tile places carry no floor, so branches on different floors at the same spot still merge. Sport/leisure and motorist places are now listed, and the venue map labels accept every class and icon the list does.
  - NYC cameras with out-of-range or 0,0 coordinates are rejected before de-duplication, so a bad copy can't hide a good one.
- **Hourly check-in (Tower usage chart, Phase 2):** the app now checks in when it opens and each time its tab comes back into view, at most once per UTC hour, shared by every tab. Before, it checked in once per page load.
  - It calls `report_client_hour` with the same fields as before plus the browser's UTC offset in minutes. The offset lets Tower chart local time; the time zone name and location are not sent.
  - Until Tower's migration 0028 is applied, the first answer is "function not found" (404 PGRST202), and the page falls back to `report_client` for the rest of the visit.
  - The hour is remembered only after Tower accepts the check-in, so a failed one is retried on the next return. Automated browsers still never check in.
  - A page that opens hidden (a background tab, a prerender) checks in only once it is shown. The schedule lives in `src/hooks/remoteRefresh.ts`, tested without a browser.
- **CI runs on Node 24**, as local development does. Node 22 has no `navigator.locks`, so the account-sync tests coming with #43 would fall back to memory-only storage there and leak into each other (#44).
- **Repo:** generated coverage reports and TypeScript build info are no longer tracked (both are ignored). The U.S. coverage baseline table and the audit's state fixture move to `docs/coverage/`; the November 11 JSON snapshots are removed and remain in Git history (linked from that README).
- **Lower Google cost.**
  - **Place panel:** looks places up with a free id-only search and then one Details call. Before, it used an Atmosphere Text Search.
  - **Lists:** ask for Pro fields only, so results rows no longer show stars or hours. The place panel still does.
  - **Photos:** load only when on screen, and the photo sorter uses only photos already shown.
- **Edge function limits:** a per-IP rate limit, a daily cap and a kill switch; see `docs/google-cost.md`.
- **CI:** e2e mocks Google; one live check runs after each deploy of main.
- **CI:** e2e fakes both check-in calls (`report_client*`), so no test check-in reaches production now that `report_client_hour` exists there. The version test also asserts that only the hourly call is made, with a UTC offset. A shared fixture fakes the check-in in every browser context as a backstop.
- **Error reports:** automated browsers that identify themselves (`navigator.webdriver`, as Playwright does) no longer send error reports, the same rule as the check-in, so neither CI's e2e runs nor the live check after each deploy can add rows to production's `client_errors`. In the mocked e2e suite, the shared fixture also fakes `client_errors` inserts in every browser context. Fixes #49.
- **Photo sorter follow-ups** (from the review of the 1.0.10 photo tabs):
  - **No sorting without a GPU.** When the browser falls back to the CPU backend, photos stay unsorted (in All) instead of freezing the page for seconds per photo.
  - **A brief network drop no longer turns sorting off until reload.** A failed model download is tried again on a later place, waiting 30 s, then 1, 2, 4, up to 10 minutes.
  - **The service worker keeps only whole model files.** A download cut short, a page served in a model file's place or a partial (206) answer is no longer cached for good, and a cache write the browser refuses, or Cache Storage failing altogether, no longer fails the download. The cache moves to `kova-v2`, which drops anything a 1.0.10 worker kept, and a failed model load clears the model cache.
  - The model ships the full Apache License 2.0 text (`public/models/photo-sorter-v1/LICENSE.txt`), as the licence requires.
- **Indoor:** a terminal or station's name no longer lands inside an atrium or courtyard in its middle.

## 1.0.11 — 2026-11-24

Syncs with iPhone build 77.

- **Cameras and tolls on a drive, like iPhone.** A driving route lists and marks speed, red-light and average-speed cameras, toll gantries and plazas, in route order with the distance to each, and draws traffic lights and stop signs on the route. The data is OpenStreetMap only, read from the public Overpass servers: where OSM has nothing, nothing is shown. Each stretch is kept for a week (up to two months when the servers are busy).
- NYC DOT traffic cameras beside the route, with their live picture. These are drawn on the map, never warned about.
- When the map-data servers are down the panel says the route could not be checked instead of showing nothing. A server that never answers is skipped after 15 s, and after two stretches in a row fail the rest of the route uses only what is cached.

## 1.0.10 — 2026-11-22

Syncs with iPhone (waypoint-ios PR #34).

- **Photo tabs on the place page, like iPhone.** A place's photos get All / Menu / Food & drink / Atmosphere tabs, and photos of the menu get their own Menu row above them. Google doesn't label photos, so the browser sorts them itself with a small image classifier (MobileNet v2, 16-bit, 3.9 MB, served with the app and kept by the service worker after the first download). Nothing is uploaded. Tabs only appear for categories that have photos; a photo the sorter isn't sure about stays under All. Sorting is skipped on a Save-Data connection. iPhone reads menus from the text in the photo; the web uses the classifier's own menu class, set high enough that a tray of food laid out in a grid isn't taken for a menu.
- Indoor: Penn Station, Grand Central and other relation-mapped stations and terminals get their name on the map, inside the largest outline. A courtyard that shares part of the outer wall is cut out instead of dropped. A cell's snapshot time must be a real date. A cell that comes back as something else (a Wi-Fi sign-in page) is skipped for a minute instead of until reload.

## 1.0.9 — 2026-11-22

Syncs with iPhone build 76.

- Indoor maps: stations and terminals mapped as multipolygons (Penn Station, Grand Central and others) draw their outlines. A member with a blank role now counts as outline (Penn Station), as on iPhone. Outlines are the outer boundary of the relation's ways, found edge by edge, so member order doesn't matter: stray ways, links between outlines and chords across a shape are left out (where they share points with the outline; lines crossing without one are invalid data and may still draw oddly, but never twice), outlines touching at one point stay separate, outlines sharing a wall draw as their joint outline (even when the wall has extra points in one copy), inner members (courtyards, atriums) are cut out as holes of the innermost outline holding them (a hole crossing its outline is left out), and shapes with no area are skipped. A point OpenStreetMap couldn't place no longer drops the whole cell. A station or terminal near a cell edge, which every neighbouring cell carries, is drawn and listed once, taken whole from one cell so two versions never mix: the one most recently confirmed against OpenStreetMap (site 1.1.1 cells record it). Something deleted from OpenStreetMap can still show from a neighbouring cell until that cell next refreshes (normally within 14 days). A cell that isn't a valid cell is remembered as empty instead of fetched on every move; a download cut off midway is tried again. Checked on live cells: JFK Terminal 5, Penn Station, Times Square and O'Hare Terminals 1 and 3 all draw. Unlike iPhone, which drops a relation chain whose ends don't meet, the web keeps any complete outline inside it. Needs waypoint-site 1.1.1, whose nightly build now asks OpenStreetMap for relation members; they came back as tags only. Airports with Mapbox plans (JFK and the other ten) keep drawing Mapbox's plan, as on iPhone.

## 1.0.8 — 2026-11-14

- Trees are read from `tiles.kovamaps.com` (Cloudflare R2) first, as on iPhone, now that the `kova-tiles` bucket allows GET from app.kovamaps.com and kovamaps.com. This costs no database time. The database stays the fallback for tiles without a file, and for local and CI builds, whose origins the bucket does not allow.

## 1.0.7 — 2026-11-14

- **Kova's own 3D trees, as on iPhone (builds 19–20).** Mapbox only stands a tree where OpenStreetMap maps one, so woods and leafy streets drew as flat green. The web now reads `tree_cover_tiles` and plants trees around the middle of the map from zoom 15. Single trees stand at their measured spots and heights (1 m canopy height map); elsewhere trees are scattered over satellite tree cover. Each tree is a trunk, a six-sided crown and a cap. The planting hash matches iPhone bit for bit (checked against Swift), so both apps grow the same trees. Florida and New York today; the rest of the US answers "no trees" once per session.
- Trees honour Tower's `features.map_trees` switch (now in `config_keys`) and are off on satellite.
- Tiles are read from `tiles.kovamaps.com` first, like iPhone, and from the database when the file host is unavailable. The file host doesn't allow browser requests yet (no CORS header), so the web reads the database for now (`TREE_FILES_ENABLED` in `src/lib/trees.ts` turns the files on once Cloudflare allows it).

## 1.0.6 — 2026-11-14

Catches the web up with iPhone builds 11–20 and the new database tables.

- **The iPhone's map.** Mapbox Standard with the iPhone's settings (CarPlayMapStyle): 3D buildings, landmarks and trees, gold motorways and trunks, day or night light from the system appearance without reloading. Satellite uses Standard Satellite. A 2D/3D button tilts the map and is remembered, like the iPhone Map View setting.
- Routes in Kova teal. Our layers (routes, traffic, indoor plans, transit, speed limits) sit in Standard's slots under the map's names; clicking a place uses Standard's place data. Classic-style tweaks still apply if a classic style is ever loaded.
- **Transit from our database.** A Transit layer draws rail lines, stations and street-level bus stops for Florida's 23 agencies from `transit_lines` and `transit_stops`, asked for in fixed squares as iPhone's TransitNetwork does. Honours Tower's `transit` switch.
- **Speed limits like iPhone.** Posted limits come from `speed_limits_in_box` (state and city records first, then the federal highway inventory for the whole US). Federal estimates are drawn dashed and lighter.
- **Fewer photo sizes.** Photos are requested at iPhone's three widths (400, 800, 1600), so the same photo is cached at fewer sizes.

## 1.0.5 — 2026-11-12

- Kova's own look instead of a Google Maps layout, matching the iPhone app's Brand palette: teal accent, coral selection, rounded-square tiles instead of pills and circles.
- The dark side rail is gone. Saved, Recents and six categories sit under the search box; the side panel floats as a card.
- Kite-shaped pins (teal for results, coral for the selected place), matching the iPhone position marker.
- New visitors open on New York City instead of a world view. An empty search offers starting ideas (JFK Terminal 4, coffee, EV charging).
- Posted limits and the version label moved into the Layers menu; the unpaved-road key shows only when zoomed in on larger screens. The Layers menu stays open while the pointer crosses into it.

## 1.0.4 — 2026-11-12

- Display and edit Home/Work favorites using the iOS role contract. Assigning a role moves it from its previous holder; Other clears it. Saved lists Home and Work first and preserves existing customizations.


## 1.0.3 — 2026-11-12

- Level with iOS builds 7-10: venues with no floor plan (theme parks, malls, stations, districts and airports Mapbox does not map) get a Browse list and their places named on the map, from the map's own tiles. Rides and shows get a "Rides & Attractions" category. 66 of the 68 Florida venues now list places (was 10).
- At storefront zoom every street names its shops, cafés and attractions.
- Honour Tower's place_labels and rural_detail switches.
- Check-ins send channel (production only from the deploy-on-main build; test from CI; dev locally) and config_keys, per Tower's contract.

## 1.0.2 — 2026-11-11

- Honor Tower web platform overrides and extended speed, traffic, transit and voice switches; default missing switches on, gate provider work and test override precedence.

- Release compatibility audit: support iOS Speed Trap reports, use text-only report popups, revoke deferred sync on sign-out/control changes, and omit query/fragment from error URLs.

- Restore Apple web sign-in alongside Google after the provider configuration was repaired. Show sign-in startup errors inline and keep the version visible.
- Improve minor-road contrast, named local-road labels, small-town labels, terrain/water contrast and explicitly mapped unpaved surfaces without new tile sources.
- Make thin place details and failed photos usable; do not label unknown opening status as closed. Abort stale/stalled place detail requests.
- Preserve focused search suggestions during map load/resize instead of reissuing proximity requests.

- Keep the posted-speed control above Layers so it cannot block airport Browse buttons.
- Retry the posted-speed layer once the map becomes idle if tile/style loading delayed its initial request; no extra pan is required.

- Read published Supabase speed-limit segments in an opt-in, bounded viewport layer.
- Refresh venue metadata on foreground, clear stale remote rows after an empty success, use session auth, and stop indoor requests when Tower disables the feature.
- Document the shared data contract and live read/OAuth checks; restore Apple OAuth after upstream provider setup.

- Start new map sessions at a U.S. overview and remember the last map area instead of resetting to Manhattan.
- Add a repeatable 50-state plus D.C. audit for search, driving, walking and nearby places, with explicit untested rural/transit/indoor status.

- Bound map tile caches and indoor cell history; use shorter map effects on modest hardware and respect reduced motion. Coalesce pointer hit tests to one per animation frame and avoid them during map movement.

- Fix a blank map caused by the deferred Mapbox stylesheet overriding the map container position.
- Make search suggestions work with touch and keyboard activation, cancel outdated requests, and explain suggestion failures.
- Add Mapbox airport floor plans, floor selection and a searchable venue directory using the iPhone app's indoor data approach.
- Begin the Kova web styling refresh with teal navigation, a visible wordmark and revised search controls; show the build and commit beside the version.


Kova platforms share major.minor (currently 1.0); each platform maintains its own patch and increasing build counter. Web releases are tagged `web-vX.Y.Z`; the build number is the GitHub Actions run and the commit is shown next to it (Account menu, Saved, Recents and the rail).

## 1.0.1 — 2026-11-09
Speed and quality pass.
- First load is much lighter: the icon font is cut from 1,085 KB to 18 KB, the map engine loads on its own after the page shell, and the code is split so browsers cache React, Supabase and Mapbox separately
- The search bar and map background paint straight from the HTML; fonts no longer block the first paint
- A service worker caches the app's files, fonts and map glyphs, so repeat visits start fast
- The Layers tile uses a bundled thumbnail instead of a Mapbox image request
- Tests now also run in Firefox, Safari, tablet and phone sizes (`npm run e2e:all`)
- Fix: browsers without WebGL showed a blank page. The app now stays usable and explains why the map is missing
- Added robots.txt; the Layers button's accessible name now matches its label

## 1.0.0 — 2026-11-09
First public release of Kova Maps for the web, aligned with iPhone 1.0.0.
- Kova Tower remote controls: update required, maintenance mode, announcement banner, update nudge, per-user messages, and the sync / traffic reports / indoor maps switches. Fails safe to normal behaviour on any error. Reports its version to Tower (`platform: web`).
- Visible version and build in the app
- Kova branding: logo mark, brand gradient, Kova pin, app icons and install manifest
- Fixes: blank map when the colour scheme changed during load; leftover `#` after sign-in; indoor label font

## 0.3.0 — 2026-11-09 (pre-release)
- Rebuilt around Google Maps' web layout: icon rail (Saved, Recents, Get app), floating search card, category chips, full-height side panel, collapse tab, Layers tile, zoom and locate controls, bottom sheet on phones
- Map moved to Mapbox GL JS (Streets, Dark, Satellite) with a live Traffic layer and clickable map POIs
- Search uses Mapbox Search Box suggestions; category chips and Enter show Google-ranked results with photos, ratings, price and open hours
- Place panel with photo gallery, Overview / Reviews / About tabs and Directions, Save, Nearby, Send to phone, Share
- Directions use Mapbox (live traffic): mode times, route options coloured by congestion, Leave now / Depart at / Arrive by, lane arrows and speed limits in mph
- Replaced the public demo services (Photon, OSRM, OpenFreeMap, Overpass) with Mapbox

## 0.2.0 — 2026-11-09 (pre-release)
- Place details from Google: photos, rating, price, hours, phone, website, reviews and a summary
- Transit directions: subway, bus and ferry legs drawn in their line colours with stop names, times and fare
- Discover shelves: Great Coffee, Dinner Tonight, Parks & Outdoors, Nightlife, Arts & Culture
- Speed limit signs and lane arrows on driving steps, from OpenStreetMap
- Indoor maps for published venues (airports, malls, stations) with a floor picker at street zoom
- Browser error reporting to the Kova Tower database
- The Google key lives in a Supabase Edge Function (`supabase/functions/google`), never in the browser
- Directions between any two places, with "My location" as an option for either end
- Multi-stop routes: add, reorder and remove stops; per-leg step lists
- Alternative routes on two-point trips, selectable in the panel or by clicking the grey line
- Edit a favorite's name, icon and colour; synced to the iPhone app
- Traffic reports: signed-in users see recent Accident / Hazard / Road Closed / Slow Traffic reports in view, can file one by clicking the map, remove their own, and flag others'
- Shareable URLs for a place or a route, browser back/forward, copy-link buttons, Escape to close

## 0.1.0 — 2026-11-09
First deploy of Kova Maps for the web at app.kovamaps.com: map, search, dropped pins, place card, drive / walk / bike directions with a step list, favorites and recents synced with the iPhone app through Supabase sign-in.
