# The Transit layer

Off by default, remembered once turned on. Three sources, each where it is best:

| Where | Lines and stations | From |
| --- | --- | --- |
| Cities in `public/transit/index.json` | Each service's line in its official colour, side by side in a shared corridor; stations with line badges; ferries | OpenStreetMap route relations (ODbL), New York's subway stations from the MTA |
| Florida | Kova's own tables (`transitNetwork.ts`) | Supabase |
| Everywhere else | Rails, ferries and stations by kind, without line colours | Mapbox Streets tiles |

Station entrances (zoom 15.7) and bus stops (16.2) come from Mapbox's tiles everywhere. The base map's own station names go while the layer is on. A tap on a station lists its lines and operators.

**Bus routes** (`public/buses/<id>.json`, OpenStreetMap) are drawn in the cities above from zoom 13: one thin blue line per street, under every rail line, with the numbers that run there along it from 14.2 ("M1 · M2 · M3 +5"). `busBuild.ts` joins the routes into streets. Coaches, school runs and night-only routes are left out. A city's file is downloaded only at that zoom.

**Colours:** the route's `colour` tag, over which `OFFICIAL` in `transitBuild.ts` puts what the operator publishes (MTA: data.ny.gov `3uhz-sej2`; Houston, NJ Transit, VRE and Toronto's streetcars: their GTFS). Then the company's (`COMPANY`: Seattle's streetcars, British operators). A line nobody has coloured gets a plain one by kind: Milan's and Amsterdam's trams, whose operators publish none, Dubai's tram, airport people movers and some regional trains.

**New York's stations** are the MTA's list (data.ny.gov `39hk-dx4f`) with its daytime routes. OpenStreetMap's routes include the night's, when the 4 stops at every local station.

**Names:** English where OpenStreetMap has it at any of the station's stops; about a quarter of Seoul's stations have none there and keep their own. Platform numbers are dropped.

**Drawing:** `transitBuild.ts` keeps one line per colour, cuts it where the services or the lines beside it change, and gives each its place in the corridor. `transitLayers.ts` offsets by that place. Around big junctions the lines can step sideways where that place changes.

## Rebuild

`npm run data:rebuild -- transit buses` fetches the cities in `scripts/transit-cities.json` (`scripts/fetch-map-data.mjs` has the queries), builds the files and checks them. Run it again if a server was too busy: it goes on from there. A city with no answer keeps the file it has. `--only=houston` on the fetcher takes one city.
