# Cameras on the map

The Cameras layer (on by default, in Layers) marks speed, red-light, average-speed and other enforcement cameras worldwide, and New York's live traffic cameras. Dots from zoom 10.5 (live cameras 11), pins from 12.3, limits from 14.5. Where pins crowd, the ones without room stay dots, enforcement cameras first. A tap opens a card with only what the data has: kind, street, limit, the way it faces, source and date. During directions the route's own cameras show instead (`RoadCamerasLayer`).

## Data

`public/cameras/`: one file per 5° square and `index.json` with the count in each, the time of the OpenStreetMap snapshot (`osmBase`) and the day each city's list was read (`asOf`, from `scripts/camera-lists.json`). A card gives its own source's day. The public Overpass servers answer too rarely to be asked on every pan. Only the squares on screen are downloaded, once per visit.

| Source | What |
| --- | --- |
| OpenStreetMap (ODbL) | `highway=speed_camera` and `type=enforcement` relations |
| data.cityofchicago.org `4i42-qv3h`, `thvf-6diy` | Speed and red-light cameras |
| opendata.dc.gov, Automated Safety Cameras | Active ones only |
| data.edmonton.ca `7fnd-72gr` | Intersection cameras. Red light only: Alberta has had them watch nothing else since April 2025, so the speed posted beside each is not shown |
| data.calgary.ca `dv2f-necx` (Open Government Licence – City of Calgary) | Red light |
| open.toronto.ca, Red Light Cameras (Open Government Licence – Toronto) | Red light. Ontario ended its speed cameras in November 2025. The file doesn't say which approach each one watches |
| data.act.gov.au `426s-vdu4` (CC BY 4.0) | Canberra's fixed, average-speed and red-light cameras, the last of which check speed too. Not the places a van may stop at, nor ones taken down. Its attribution is below |
| data.cityofnewyork.us `pvqr-7yc4`, `inkn-q76z` | New York's speed and red-light cameras, from their tickets (below) |
| NYC DOT, through our `google` function's `/nyc/cameras` | Live pictures, not enforcement |

On December 24, 2026: Chicago 509 sites, Washington DC 333, Toronto 295, Edmonton 68, Calgary 57 and Canberra 28. A site listed once per approach is one pin, and its card names every way it faces ("Faces east and west"). A city's own record replaces OpenStreetMap's copy within 60 m. OpenStreetMap tags every kind `speed_camera`, so a city's red-light camera replaces a speed camera there too (`sameKind`): 43 in Calgary, 13 in Edmonton, 13 in Washington DC, 3 in Canberra and 2 in Toronto. A red-light camera beside a city's speed camera stays. New York is the exception: there a camera somebody mapped wins over a corner within 80 m.

**Canberra's attribution.** "Traffic speed camera locations" © ACT Government (Access Canberra), from [data.act.gov.au](https://www.data.act.gov.au/d/426s-vdu4), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Kova modified it: vans' places and cameras taken down are left out, sites listed once per approach are joined, kinds and names are rewritten, and places are rounded to about a metre. Each Canberra card links the dataset and the licence and says "Modified by Kova" (`CREDITS` in `CameraMapLayer.tsx`), as the licence asks.

**New York** publishes no list of its cameras, but every ticket names the corner ("EB E 149TH ST @ MORRIS AVE"). `parseNYC` finds each corner on the city's own street centerlines, for corners with at least 20 tickets in the last half year and one in the last 45 days, and takes the posted limit from there. On December 24, 2026: 2,025 speed and 581 red-light corners. 22 more entries in the tickets (a corner and a direction) are left out: the streets named don't meet, or meet at places too far apart to choose between.

Tickets are typed by hand, so names are read in this order: as written; by the street's other names ("6 AVE" is Avenue of the Americas); then by likeness, up to three slips, and only where a single corner in that borough fits and the streets come within 100 m of each other (40 m for a misspelt one). A street that exists as written is never turned into another. "115 AV. 125 ST - 135 ST" names a block, so its pin stands on that street, as far from the one corner as from the other, and its card says that. A misspelt name, or streets that only come near each other, makes the pin a best match, and its card says "closest match". The build lists every corner read by likeness and every one left out in `scripts/nyc-corners.txt`, to be looked over; a rebuild's changes show in its diff. Two streets that meet at two places over 100 m apart are settled by the first of these that fits, and the card says "closest match":

1. **The ticket's direction:** one place lies on the carriageway that runs the way the ticket says (`trafdir` in the centerlines), and the other doesn't.
2. **Halfway:** the places are at most 200 m apart, as at the two ends of a loop. The pin stands between them, at most 100 m from either.

Streets closed to cars are never a likeness.

`scripts/nyc-places.json` has the corners looked up by hand, each with what it rests on: a street renamed or co-named since, a gate or hospital instead of a street, an exit by its number. Each names streets in the city's file, so one that has gone is reported and not drawn.

Where a road's parts at the corner post different limits, the card gives none. The order of the city's rows changes nothing. The pin stands on the corner, not the pole, and its card says so.

**Countries left out by law:** France and its departments, Germany, Switzerland, Austria, Belgium, Luxembourg, Slovakia, Turkey, Cyprus, and Bosnia and Herzegovina, plus 2 km over their borders, as in the iPhone app (`CameraWarningLaw`). Their cameras are never in the files. The build stops if a country's outline is missing.

## Switches in Tower

- `features.map_cameras`: this whole layer and its button. Read by the web only.
- `features.toll_traffic_cameras`: New York's live cameras here, and those and toll points on a drive, as on iPhone and Android. Maintenance doesn't pause it.

Both are on unless Tower says `false`, for everyone or in `platform_overrides.web`. See [SUPABASE.md](SUPABASE.md).

## Rebuild

`npm run data:rebuild -- cameras` fetches everything (`scripts/fetch-map-data.mjs`), builds the files and checks them, including that the forbidden countries are empty. Run it again if a server was too busy: it goes on from there. `npm run data:rebuild -- cameras --only=cities` asks the cities that publish a list and not the world. A source it couldn't get keeps what is published, and its day. Without the countries' outlines nothing can be left out by law, so all the camera files stay as published. The other parts are built all the same, and the command ends with 2.

**Where the dates come from.** `scripts/camera-lists.json`, in git, has for each city's list the address it was read at, the day (`read`) and the SHA-256 of the answer. The fetcher writes it; the answers themselves stay out of git. The build takes `asOf` from it, never from the files' own times, which copying changes, and stops with `public/cameras/` as it was when an answer isn't the one recorded: delete that answer and fetch it again. `cameraTiles.test.ts` checks that every day in `index.json` is the record's. Commit the record with the cameras. To check a list, fetch its `url` and compare `shasum -a 256`: the same hash means the same list, and another only that the city has changed it since.

A server whose copy of OpenStreetMap is over two weeks old is passed over. The world is asked for in 20 parts, and unless all have come OpenStreetMap's cameras stay as they are.
