# Cameras on the map

The Cameras layer (on by default, in Layers) marks speed, red-light, average-speed and other enforcement cameras worldwide, and New York's live traffic cameras. Dots from zoom 10.5, pins from 12.5, live cameras from 14, limits from 14.5. A tap opens a card with only what the data has: kind, street, limit, the way it faces, source and date. During directions the route's own cameras show instead (`RoadCamerasLayer`).

## Data

`public/cameras/`: one file per 5° square and `index.json` with the count in each and the time of the OpenStreetMap snapshot. The public Overpass servers answer too rarely to be asked on every pan. Only the squares on screen are downloaded, once per visit.

| Source | What |
| --- | --- |
| OpenStreetMap (ODbL) | `highway=speed_camera` and `type=enforcement` relations |
| data.cityofchicago.org `4i42-qv3h`, `thvf-6diy` | Speed and red-light cameras |
| opendata.dc.gov, Automated Safety Cameras | Active ones only |
| data.edmonton.ca, intersection safety cameras | |
| NYC DOT, through our `google` function's `/nyc/cameras` | Live pictures, not enforcement |

A city's own record replaces OpenStreetMap's copy within 60 m. **New York publishes no list of its speed-camera locations,** so what shows there is what mappers have found: far fewer than the city runs.

**Countries left out by law:** France and its departments, Germany, Switzerland, Austria, Belgium, Luxembourg, Slovakia, Turkey, Cyprus, and Bosnia and Herzegovina, plus 2 km over their borders, as in the iPhone app (`CameraWarningLaw`). Their cameras are never in the files. The build stops if a country's outline is missing.

## Rebuild

1. Ask Overpass, region by region (the whole world at once times out), and save as `cam1.json`, `cam2.json`…: `[out:json][timeout:180];(node["highway"="speed_camera"](BOX);relation["type"="enforcement"](BOX);)->.a;.a out body;node(r.a);out body;`
2. Save the cities' files beside them as `chicago-speed.json`, `chicago-red.json`, `dc.json`, `edmonton.json`, and Natural Earth's 10 m countries as `countries.json`.
3. `npx vite-node scripts/build-road-cameras.ts <folder>`
4. `npx vitest run src/lib/camera` checks the files and that the forbidden countries are empty.
