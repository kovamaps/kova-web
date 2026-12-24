# The Transit layer

Off by default, remembered once turned on. Three sources, each where it is best:

| Where | Lines and stations | From |
| --- | --- | --- |
| Cities in `public/transit/index.json` | Each service's line in its official colour, side by side in a shared corridor; stations with line badges; ferries | OpenStreetMap route relations (ODbL), New York's subway stations from the MTA |
| Florida | Kova's own tables (`transitNetwork.ts`) | Supabase |
| Everywhere else | Rails, ferries and stations by kind, without line colours | Mapbox Streets tiles |

Station entrances (zoom 15.7) and bus stops (16.2) come from Mapbox's tiles everywhere. Bus routes aren't drawn. The base map's own station names go while the layer is on. A tap on a station lists its lines and operators.

**Colours:** the route's `colour` tag, over which `OFFICIAL` in `transitBuild.ts` puts what the operator publishes (MTA: data.ny.gov `3uhz-sej2`). A line nobody has coloured gets a plain one by kind.

**New York's stations** are the MTA's list (data.ny.gov `39hk-dx4f`) with its daytime routes. OpenStreetMap's routes include the night's, when the 4 stops at every local station.

**Names:** English where OpenStreetMap has it at any of the station's stops; about a quarter of Seoul's stations have none there and keep their own. Platform numbers are dropped.

**Drawing:** `transitBuild.ts` keeps one line per colour, cuts it where the services or the lines beside it change, and gives each its place in the corridor. `transitLayers.ts` offsets by that place. Around big junctions the lines can step sideways where that place changes.

## Rebuild

1. For each city in `scripts/transit-cities.json`, ask Overpass and save as `tr-<id>.json`:

```
[out:json][timeout:120][bbox:SOUTH,WEST,NORTH,EAST];
relation["type"="route"]["route"~"^(subway|light_rail|tram|monorail|ferry)$"]->.a;
relation["type"="route"]["route"="train"]["service"!~"long_distance|high_speed|night|international|regional|tourism|car"]->.b;
(.a;.b;)->.r; .r out body; node(r.r); out body qt;
way(r.r)["public_transport"!="platform"]["railway"!="platform"]; out body geom qt;
```

2. For New York, save `https://data.ny.gov/resource/39hk-dx4f.json?$limit=600` as `mta-stations.json`.
3. `npx vite-node scripts/build-transit.ts <folder>`. A city with no answer keeps the file it has.
4. `npx vitest run src/lib/transit`
