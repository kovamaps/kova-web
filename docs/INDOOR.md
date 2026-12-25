# Indoor maps

What a venue shows, by where its plan comes from:

| Venue | Floor plan | Browse directory |
| --- | --- | --- |
| JFK, LaGuardia, Newark | Mapbox indoor tiles (`mapbox.indoor-v3`) | The whole airport, from `public/indoor/<code>.json`, joined by the plan's labels |
| Other airports | Mapbox indoor tiles | The plan's labels, gathered as their tiles load |
| Big stations and malls, a few stadiums, New York's Penn Station, Moynihan, Grand Central, Oculus, Atlantic Terminal and Jamaica (`public/venues/index.json`) | A snapshot of OpenStreetMap in `public/venues/<id>.json`, merged with the cells below where there are any | The snapshot's places |
| Stations and malls in Tower's `venues` | Cells at `https://kovamaps.com/indoor/` (see [SUPABASE.md](SUPABASE.md)) | The cells' places |
| Everywhere else in `venues` | None | Places in the map's own tiles |

The rules follow the iPhone app (kova-maps-ios `docs/INDOOR.md`, PR #130).

## JFK, LaGuardia and Newark

`public/indoor/{jfk,lga,ewr}.json` hold each terminal's outline and its gates, food, shops, lounges, restrooms and services, plus the AirTrain, buses, curbs and car parks outside. Only the airport on screen is downloaded.

**Source:** OpenStreetMap through the iPhone app's `IndoorCells/`, read December 22, 2026 (`osmBase` in each file has the time). © OpenStreetMap contributors, ODbL 1.0; the directory's footer says so. Nothing in the files comes from Mapbox, Apple or Google.

**Rebuild** after a new sync in kova-maps-ios:

1. Copy the Overpass times (`osm3s.timestamp_osm_base`) into `AIRPORTS` in `scripts/build-nyc-airports.ts`.
2. `npx vite-node scripts/build-nyc-airports.ts <path to IndoorCells>`
3. `npx vitest run src/lib/airport` checks the counts, terminals and floors, then review the JSON's diff.

**Rules** (`src/lib/airportBuild.ts`)

- A floor is listed only if somebody mapped it. Places without one are still listed, with no level, and are never drawn on a floor. Floors that kova-maps-ios inferred for gates are left out.
- Floors are numbered as signs number them. Where mappers count from 0 every floor goes up by one, terminal by terminal. A terminal whose shops already stand on its top floor (`building:levels`) keeps its numbers: LaGuardia Terminal B's Level 4.
- A label on Mapbox's plan stands for the mapped place of the same name it fits best (within 60 m; gates 150 m) and gives it its floor and spot. Nearest fits best, but a label on a floor OpenStreetMap has the place on counts as 15 m nearer. Labels nobody has mapped (most checkpoints and carousels) get their own row once their tiles have loaded.
- A floor goes by its sign where OpenStreetMap has one (`level:ref`): "3A" for `level=3.5`. A sign that counts differently from `level` is used only when every floor of the building has one. The files keep signs that aren't numbers in `signs`. Stations and malls follow the same rule (`floorNames` in `indoor.ts`). None of the three airports has a `level:ref` yet.
- Staff, cargo and private places are left out.

**Known gaps** in the December 2026 data

- Security: one checkpoint at JFK, none at LaGuardia or Newark. Baggage claim: one, at Newark. The others appear only from Mapbox's labels, as you look at a terminal.
- No LaGuardia gate has a mapped floor.
- JFK's New Terminal 1 and Terminal 6 have outlines and no interior.
- Names are OpenStreetMap's, misspellings included. Fix them there.
- LaGuardia Terminal B's floor 3A ("Mezzanine Level", `floor_id` `fcbe54ab7f824fe8aef5e9d3`) is nearly empty in Mapbox's tiles, and the app draws all there is (read December 23, 2026, from the zoom 15 to 18 tiles):
  - `indoor_floorplan`, 4 shapes: one bar (Orpheus & Apollo), one corridor, the public area around them, and one "inaccessible" shape that covers the rest of the floor and draws as plain grey.
  - `indoor_label`, 9 on the floor: the bar, four stairs, a ramp, and the names of the other three shapes, which aren't places and stay hidden. No gates, restrooms or shops. A tenth label is the floor's own caption and has no `floor_id`.
  - Everything but the grey is at the terminal's southeast end, near 40.7722, -73.8696. Anywhere else 3A looks blank.
  - The garage has a 3A too (`61bd4a9a035747d2b00bcfb0`, "Parking"), joined to this one: two shapes, no places.
  - Anything more, such as what fills the grey, has to come from our own plans (Tower's Floor Plan Studio).
- If Mapbox's indoor tiles fail, no plan is drawn at these airports. Browse still works.

## What floors are called

`src/lib/airportSigns.ts` reads a whole building's floors together, so one building never mixes two styles:

- A bare "M" is the mezzanine over the floor below it: "2M", unless the airport calls it only that.
- Where some floors say "L2" and others "3", all say L.
- "-1" is "B1", except where the building has a floor 0 (Heathrow, Paris, Dubai), which sign their basements "-1".
- Newark goes by L in every terminal: A is L1, L2, L3; B and C are L1, L2, M (gates), L3, L4. The airport's own map (newarkairport.com, read December 24, 2026) lists Terminal C as Level 1 (Baggage Claim), Level 2 (Economy Check-In), Mezzanine (Departures), Level 3 (Premier Check-In) and AirTrain, so M is "Mezzanine" in words. It gives the AirTrain's floor no number; L4 is the tiles', with "AirTrain Level" beside it in the list. For Terminal B it says "Departures Level" where the tiles say M.
- LaGuardia Terminal B's 2 is "AL", seen in Apple Maps. A `level:ref` in OpenStreetMap still wins.
- Two floors that would end up with one name keep the tiles' names. Denver's Jeppesen Terminal has a numbering slip in the tiles (5, 6, 5) that can't be told right from here.

## Stations, malls and stadiums

`src/lib/venuePlan.ts` makes a plan from the OpenStreetMap elements around a venue, `stationLayers.ts` draws it in the airports' colours and badges.

- **Whose floors:** only what is within the venue's radius counts, so Penn Station doesn't offer the 34th floor of an office tower. At a station whose outline is mapped, places more than 30 m outside it are left out. A smaller venue inside or beside a bigger one (Moynihan at Penn Station) keeps its own places.
- **Which floors:** at least three things mapped on it, or lying between two that have. Ramps and landings on half floors join the floor nearest the street, unless a `level:ref` names them.
- **Names:** `level:ref` as before; words ("EG", "3. UG") only when every floor has one, else G, 1, B1.
- **It opens** on the street's floor, or the nearest one with at least fifteen rooms, twelve named places or four platforms.
- **Railways:** platforms by number, or by where the subway goes ("Uptown & Queens"), tracks with their numbers, lifts and street entrances. Only the snapshots have these; the nightly cells don't, which is why Penn Station has one. A platform is on the plan of every station it runs under.
- **Penn Station's B1:** both concourses' outlines, the shops and food, the NJ Transit ticket office and machines, and the lifts to Tracks 1 to 10. OpenStreetMap has no walls for the shops, so they are pins. Fifteen of these and five lifts have no floor there. `scripts/venue-floors.json` gives each one, with its evidence: all stand inside NJ Transit's concourse as its deed draws it on -1, and outside that deed's lower floor. Every build looks again (`venueFloors.ts`): a place that has left the area, or an area that has changed floor, loses the floor, and the build says so. Nobody has confirmed it on site. The same file corrects two misspelt shop names.
- **Grand Central and the Oculus:** Grand Central goes from its shops on 1 to Grand Central Madison's platforms on B3 and B4, with a sign at the gate to each track. The Oculus opens on B1, where its shops are; its street floor has next to nothing mapped. OpenStreetMap has almost no shop walls in either, so shops are pins. Fulton Center is on the list and has too little mapped for a plan.
- **A stadium's outline** is its walls only in its own snapshot (`kova:footprint`): Madison Square Garden's would cover Penn Station.
- **The base map** lies flat and hides its place names under such a plan, as at airports. It does for any floor someone picks, however little is on it (Grand Central's dining level is a dozen shapes). Street names and house numbers stay off it too, at airports as well (`planStreets.ts`). Standard draws its own over every layer an app can add and out of any `clip` layer's reach, so its two switches, `showRoadLabels` and `showPlaceLabels` (house and block numbers go by the second), are off while a plan shows. In their place the same names come from Mapbox Streets, under the plan, with a `clip` layer that takes them off the ground the plan covers: its shapes and pins with 18 m around them, as a few dozen rectangles (`groundOf`). House and block numbers (from zoom 17 and 16) and the names of water and landforms are written again the same way; neighbourhoods and towns aren't, as Standard itself stops naming them at zoom 15. Route shields around the building are gone meanwhile; leaving the plan brings everything back. `e2e/plan-labels.spec.ts` checks the pixels: hiding our names changes none on the floor. Mapbox places names before it reads the clip, so when the clip's ground changes one more frame is asked for (`placeNamesAgain`); without it a name stays on the plan until the map next moves.
- **The floor it opens on** (`openingLevel`): the street's, or the nearest one mapped as a plan. A mall opens on the nearest such floor with at least a quarter as many shops as its busiest: Les 4 Temps, Tysons Corner and Park City Center on 1, not on a street floor with a few of them. A car park is never a plan. A test holds every published mall to this.
- **Below the street** a pale veil (`indoor-veil`; dark at night) fades the streets, so platforms aren't read as more roads.
- **Labels, loudest first:** gates and tracks are white on slate plates, a track by its number until zoom 18.2 has room for "Track 23"; places have a badge and a name in its colour; halls and passages are plain grey words. Each fades in over a quarter of a zoom level.

**Rebuild the snapshot:** `npm run data:rebuild -- venues`. `scripts/world-venues.txt` lists the venues (`id|name|short name|lat|lon|radius|kind`); the script prints each one's floors and leaves out any whose opening floor isn't mapped well enough.

**Stadiums:** on December 24, 2026 OpenStreetMap was asked for every stadium and arena in the world with rooms mapped by floor. Those with a plan: The O2, KFC Yum! Center, State Farm Center, Gies Memorial Stadium, MAPEI Stadium and Nagoya's IG Arena. Allianz Arena, Wembley, Ball Arena, MEO Arena, RCDE Stadium, Millerntor-Stadion, Yankee Stadium, MetLife, Barclays Center, SoFi and Camp Nou have next to nothing inside; they stay on the list and will appear once mapped. Madison Square Garden has nothing inside either.

## How it behaves

- **Units by day** take a breath of their badge's colour (`UNIT_TINT`): food is peach, shops are cream, medical is mint. At night they are all one slate, as Apple's are.
- **Colours:** the night palette (`PALETTE` in `indoorLayers.ts`) is sampled from Apple Maps' own JFK, LaGuardia and Newark, as in the iPhone app. While a night plan shows, the ground is navy and the map's roads are grey (`PLAN_ROADS` in `mapStyle.ts`); both go back after. Satellite keeps its own ground and roads.
- **"Look Inside"** (`lookInside.ts`) names each building with a plan from zoom 14 until the plan has faded in. A tap goes to zoom 17. Car parks have none.

- **Zoom:** the plan fades in between zoom 15.6 and 16.4, and the 3D buildings over it lie flat. The floor button is there only while the plan can be seen. Gates and wayfinding come first, then shops (16.3), restrooms (16.6), services (17.2), each a dot a little sooner, and lifts, escalators and stairs (17.5).
- **The floor a terminal opens on** (`openingAtGates`, as in the iPhone app) is the one with its gates, as in Apple Maps, where Mapbox's own default is baggage claim or the street door: JFK Terminal 4 on 3, LaGuardia B on AL, Newark A on L2, and Newark B and C on their gates floor, which Newark calls M. "Gates Level" comes before "Check-In & Gates Level", and one shared with baggage claim last. Of two alike the upper opens. A floor picked by hand stands. Each terminal is settled by itself: where A shares its ground floor with B and its gates floor with C, A and C open on the gates and B on the ground.
- **A floor two terminals share, with one of them on another level**, is drawn only in the one that is on it (`floorShapes.ts`). The tiles give a shape its floor and not its building, so it goes by the walls it stands in. A hall that runs through both is one shape: it stays, under the other terminal's own floor and without its outline there. None of the eight airports looked at (JFK, LGA, EWR, ATL, LHR, ORD, DFW, MIA; December 24, 2026) has such a floor now.
- **Floors:** changing a building's floor crossfades in 0.22 s, once the new floor's shapes are ready and at most 0.25 s after the tap. Terminals arriving with their tiles don't fade. Choosing one also moves the terminals it connects to (Mapbox's `connected_floor_ids`), and each keeps the last floor that reached it, so panning never changes a floor. With reduced motion there is no fade.
- **Browse:** the terminal on screen comes first; search takes a terminal too ("coffee t4"). Choosing a row moves the camera, marks the place and switches to its floor, waiting up to 15 s for its building to load. The floor is the one the plan's label of that name is on, once it has loaded; OpenStreetMap's number stands in until then. Stopping the flight or opening something else gives the row up. A row in the list can still show OpenStreetMap's number until you have been near it (JFK Terminal 4's B31 is Level 2 there and floor 3 on the plan).
- **Kinds:** a label's badge, zoom, directory group and whether Google is asked all come from `KIND_RULES` in `mapboxIndoor.ts`. The tiles' `class` alone doesn't say: check-in, lounges and baggage offices are all "travel".
- **The base map** hides its 3D buildings and its own place names while a plan is on screen; they are every floor's at once.
- **Taps:** unnamed restrooms, lifts, escalators and stairs open too. They, gates, checkpoints, check-in, carousels, ATMs, taxi lines and pick-up curbs, train, bus and shuttle stops, and parking are never looked up at Google, which bills each search. Car rental desks are businesses and still are. The map moves only if the card would cover the place, and keeps its zoom.

Code: `src/components/IndoorLayer.tsx` ties together `airportFloors.ts` (which building and floor), `indoorLayers.ts` (map layers), `airportDirectory.ts` (rows and search), `IndoorFloorPicker.tsx` and `IndoorDirectory.tsx`.

**Not on the web yet:** walls in 3D, garages and curbs drawn on the map (they are in Browse), reporting a missing place, and floors that follow you.
