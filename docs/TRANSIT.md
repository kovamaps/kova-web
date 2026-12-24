# The Transit layer

Off by default, remembered once turned on. Three sources, each where it is best:

| Where | Lines and stations | From |
| --- | --- | --- |
| Cities in `public/transit/index.json` | Each service's line in its official colour, side by side in a shared corridor; stations with line badges; ferries | OpenStreetMap route relations (ODbL), New York's subway stations from the MTA |
| Florida | Kova's own tables (`transitNetwork.ts`) | Supabase |
| Everywhere else | Rails, ferries and stations by kind, without line colours | Mapbox Streets tiles |

Station entrances (zoom 15.7) and bus stops (16.2) come from Mapbox's tiles everywhere. The base map's own station names go while the layer is on. A tap on a station lists its lines and operators.

**Bus routes** (`public/buses/<id>.json`, OpenStreetMap) are drawn in the cities above from zoom 13: teal dashes on a pale band along the street, under every rail line and thinner. From 13.6 a square teal plate names the routes there ("M1 · M2 · M3 +5"). Rail lines are solid with round bullets, and their badges are placed first. `busBuild.ts` joins the routes into streets. Coaches, school runs and night-only routes are left out. A city's file is downloaded only at that zoom.

**Colours:** the route's `colour` tag, over which `OFFICIAL` in `transitBuild.ts` puts what the operator publishes (MTA: data.ny.gov `3uhz-sej2`; Houston, NJ Transit, VRE and Toronto's streetcars: their GTFS). Then what is known by name or company (`KNOWN`, which says whose each colour is, `FERRY_REF`, `COMPANY`). Only an operator's own colour goes over a mapped one, with one exception: Amsterdam's trams (`WHOLE_NETWORK`). A line nobody has coloured gets a plain one by kind.

- **Ferries:** the operator's GTFS for NY Waterway, Staten Island, Seastreak, San Francisco Bay, King County and Vancouver's Aquabus, all checked against the live feeds on December 24, 2026. Sydney's F1 to F10 are OpenStreetMap's; its unnumbered ones wear New South Wales's ferry green, from Wikipedia.
- **Trams:** Wikipedia's line modules for Amsterdam (the network map's colours), Dubai and Atlanta; Wikidata's one orange for Milan. ATM's and GVB's own GTFS give their trams none, so these are not the operators' own data. MARTA's gives its streetcar #0000FF, and #FF00FF before that: a placeholder beside its Blue Line, so not used.
- **Railways in Tokyo and Osaka** with no line colour wear their company's, from Wikipedia's line modules.
- **Still plain, no published colour found:** Golden Gate Ferry, Toronto's (Wikipedia's blue has no operator behind it), San Diego's, Washington State Ferries, BC Ferries, the Statue of Liberty and Liberty Landing ferries, Hong Kong's and Stockholm's boats, some Thames routes, Rome's trams, airport people movers and some regional trains.

**New York's stations** are the MTA's list (data.ny.gov `39hk-dx4f`) with its daytime routes. OpenStreetMap's routes include the night's, when the 4 stops at every local station.

**Names:** English where OpenStreetMap has it at any of the station's stops; about a quarter of Seoul's stations have none there and keep their own. Platform numbers are dropped.

**Drawing:** `transitBuild.ts` keeps one line per colour, cuts it where the services or the lines beside it change, and gives each its place in the corridor. `transitLayers.ts` offsets by that place. At night a very dark line gets a pale edge. Around big junctions the lines can step sideways where that place changes.

## Rebuild

`npm run data:rebuild -- transit buses` fetches the cities in `scripts/transit-cities.json` (`scripts/fetch-map-data.mjs` has the queries), builds the files and checks them. Run it again if a server was too busy: it goes on from there. A city with no answer keeps the file it has. `npm run data:rebuild -- transit --only=houston` takes one city. A server whose copy of OpenStreetMap is over two weeks old is passed over.
