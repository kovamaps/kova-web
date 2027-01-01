# Live traffic cameras

The Live cams layer (off by default, in Layers) shows pictures from public traffic cameras: about 8,600 in 12 agencies' lists, and New York's. Speed and red-light cameras are another layer, [CAMERAS.md](CAMERAS.md).

## What is covered

Every feed here is public, needs no key and answers the browser directly. Their terms were read, and the pictures loaded on a page of ours, on January 1, 2027. Transport for London's page turns away automated readers, so its terms come from a search engine's account of it.

| Feed | Coverage | Cameras | List | Pictures | Terms |
| --- | --- | --- | --- | --- | --- |
| [Caltrans CWWP2](https://cwwp2.dot.ca.gov/documentation/cctv/cctv.htm) | California's highways: Los Angeles, San Francisco Bay, San Diego, Sacramento, Fresno and the rest | 2,668 | JSON for each of 12 districts | JPEG, every 1 to 15 min | [Public domain](https://dot.ca.gov/conditions-of-use) unless marked otherwise; made "for integration into your application" |
| [City of Austin](https://data.austintexas.gov/d/b4k4-adkb) | Austin | 516 | Socrata JSON | JPEG, every few min | Public domain |
| [Iowa DOT](https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5) | Iowa: Des Moines, Cedar Rapids, Iowa City, Davenport and the interstates | 656 | ArcGIS layer | JPEG, about every min | CC0. Also [Iowa DOT's GIS data terms](https://iowadot.gov/policies-statements/terms-use): as is, and whoever uses the data covers the state for claims from that use |
| [Kentucky (KYTC, TRIMARC)](https://www.arcgis.com/home/item.html?id=54ca2c585b1b4b4dab1e5024f9b9e532) | Louisville, Lexington, northern Kentucky | 236 | ArcGIS layer | JPEG, every 2 min | CC0 |
| [City of Toronto](https://open.toronto.ca/dataset/traffic-cameras/) | Toronto | 324 | GeoJSON | JPEG, every 1 to 3 min | [Open Government Licence – Toronto](https://open.toronto.ca/open-data-licence/), with its sentence |
| [York Region](https://www.arcgis.com/home/item.html?id=a30c307c24524130845a7c6095e58997) | Markham, Vaughan, Richmond Hill, Newmarket | 385 | ArcGIS layer | JPEG, about every min | [York Region Open Data Licence](https://www.arcgis.com/sharing/rest/content/items/78cc02388af248c0b7a30eda6adfade0/data), commercial use allowed, with its sentence |
| [City of Calgary](https://data.calgary.ca/d/k7p9-kppz) | Calgary | 219 | Socrata JSON | JPEG, about every min | [Open Government Licence – City of Calgary](https://data.calgary.ca/stories/s/Open-Calgary-Terms-of-Use/u45n-7awa), with its sentence |
| [DriveBC](https://catalogue.data.gov.bc.ca/dataset/bc-highwaycams) | British Columbia: Vancouver, Victoria, Kelowna and the highways | 1,021 | CSV | JPEG, every 2 to 15 min | [Open Government Licence – British Columbia](https://www2.gov.bc.ca/gov/content/data/policy-standards/open-data/open-government-licence-bc), with its sentence. Cameras other parties provide are left out |
| [Transport for London JamCams](https://tfl.gov.uk/info-for/open-data-users/) | London | 811 | JSON | JPEG, every few min | [TfL Transport Data Service](https://tfl.gov.uk/corporate/terms-and-conditions/transport-data-service): commercial use allowed, "Powered by TfL Open Data", 500 calls a minute for each feed |
| [Hong Kong Transport Department](https://data.gov.hk/en-data/dataset/hk-td-tis_2-traffic-snapshot-images) | Hong Kong | 968 | XML | JPEG, every 1 to 2 min | [DATA.GOV.HK terms](https://data.gov.hk/en/terms-and-conditions): commercial use allowed, with credit |
| [LTA Singapore](https://data.gov.sg/datasets/d_6cdb6b405b25aaaacbaf7689bcc6fae0/view) | Singapore: all its API has now | 8 | JSON | JPEG at a new address each time | [Singapore Open Data Licence](https://data.gov.sg/open-data-licence), with its sentence |
| [Fintraffic Digitraffic](https://www.digitraffic.fi/en/road-traffic/) | Finland's main roads: Helsinki, Tampere, Turku, Oulu | 808 | GeoJSON | JPEG, about every 10 min | CC BY 4.0. About 60 requests a minute from one visitor |
| NYC DOT | New York | its whole list | Our `google` function's `/nyc/cameras`, as before | JPEG, every few s | As before this layer: not read again |

No limit is published for the others. Kova keeps well under those that are: see [Loads](#loads).

## What is not, and why

"Needs a key" below means the picture or its list can be had only with one, and it would have to stay on our server. None of these is integrated, in whole or in part.

| Feed | Why not | What would change it |
| --- | --- | --- |
| Illinois, Travel Midwest (Chicago) | The list is CC BY-SA 2.0, but its server answers 403 to a picture on any page but its own. That is a refusal, and Kova doesn't get round it | Ask Illinois DOT |
| Lake County, Illinois (PASSAGE) | No licence found for the pictures | Ask the county |
| Ontario 511 | The API needs a key. The open file of cameras ended the connection each time | A key |
| Alberta 511 | Needs a key | A key |
| Ottawa | Needs a key and a certificate; 60 s for each user | [Register](https://traffic.ottawa.ca/en/opendata) |
| Québec 511 | CC BY 4.0, but it links to a page with video, and has no still | A still |
| Montréal | An archive of annotated pictures, no live list | A live list |
| Georgia 511, Arizona 511 | Need a developer key; 10 calls a minute | A key, and a server route |
| North Carolina (DriveNC), Ohio (OHGO) | Need registration and a key | The same |
| Oregon (TripCheck) | Needs a key; all rights reserved | A key and permission |
| Washington (WSDOT) | Needs an access code, and no terms for using the pictures were found | A code, and terms in writing |
| Seattle | No licence, and no picture addresses in the list | Ask SDOT |
| Pennsylvania (PennDOT) | A request form and a video sharing agreement | Sign it |
| Maryland (CHART) | Video only, all rights reserved | Permission |
| Delaware | Video streams only | A still |
| Texas (TxDOT), Florida (FL511), New Jersey, Massachusetts, Virginia, Colorado, New York State 511, Michigan | No documented feed without a key, or no terms that could be read | Terms in writing |
| Minnesota, Nevada, Utah | Not looked at one by one. Nothing is known to allow it | Read their terms |
| Washington, DC | CC BY 4.0, but places only, no pictures | Pictures |
| Sioux Falls | CC BY, but the picture addresses are empty | Addresses |
| Sydney (Transport for NSW) | CC BY, but 7 of 8 pictures tried were a "temporarily unavailable" page | Pictures that answer |
| Queensland | CC BY 4.0, but the key they publish for everyone was over its quota | Our own key, and a server route |
| New Zealand (NZTA) | The terms couldn't be read | A written request |
| Madrid | Its picture server answers 403 | Ask the city |
| Nottingham | Open licence, but the list answers 404 | A list |
| Basque Country | Pictures over plain http, which a browser won't show on our page | https |
| Iceland | The licence wasn't confirmed | Confirm it |

## Nothing to deploy

There is no new server route, no key and no secret. The `google` function is as it was. If a feed with a key is added later, its route goes on top of the function's production source (branch `release/google-v11-bus`), not main's, and its key goes in that function's secrets, never here.

## On the map

Pictures are the point, so a dense map of pins isn't. `LiveCamerasLayer.tsx` draws, `LiveCameraDock.tsx` has the strip and the picture, and `liveCameras.ts` decides what shows.

- **Zoom 6 to 13:** counts that open up when tapped, and a dot for a camera on its own. Below 6, nothing.
- **From 12:** the strip, and a small pin for each of its 12.
- **From 13:** a small dot for every other camera.
- **The strip** at the foot of the map has those 12, the nearest to the middle of what can be seen, one for each pole ("3 views"). Pointing at one marks it on the map. It folds to a button, and starts folded on a phone.
- **A picture** opens in a corner, or along a phone's foot, never over the whole screen. The map stays free to move and tap, and moves by itself only when the camera would be hidden. Previous and next go through the strip's cameras, and a pole's other views are a tap away.
- **On a drive** the strip has the cameras within 80 m of the route, in the order you meet them, and no others are marked. The route's details list them with the layer off too.

## Loads

- A picture goes straight from the agency to the visitor's browser, so the agency sees the visitor's address as any website would. Nothing is asked for until the layer is on or a camera is opened, and only for cards scrolled into the strip.
- An open picture loads again every 60 or 120 s (New York's every 4 s), a card in the strip no more than every 90 s, and neither in a hidden tab. A picture already had is shown again, not asked for again, when a card scrolls back or a picture is closed.
- A camera that stops answering keeps its last picture, marked Paused. A "no picture" card says "No picture now" where the agency lets the page read the picture (`isNotice`).
- Each picture's address is made in `liveFeeds.ts` from a short key that has to look right, so the data files can't send a browser anywhere else.

## Rebuild

`npm run data:live-cameras` reads every agency's list into `public/live-cameras/`; add names (`-- toronto london`) for only those. It takes about three minutes. Cameras come and go, so run it every month or so: until then a new camera is missing and a dead one says "No picture now".

Each picture is asked for once, and a camera is left out when nothing answers, when its picture is over a day old, or when three or more cameras show the same "unavailable" card. Finland's and Singapore's aren't asked for: their lists say which are taken. An agency whose list can't be had, or where fewer than a fifth have a picture, keeps its file, and the command ends with 2. So does one whose list shrinks by over 30 %, in case it is only partly down; `ACCEPT_FEWER=1` takes it anyway. `LIST_DROPPED=1` lists what was left out. `index.json` has each file's count, extent and day, and is always made from the files.

To add an agency: its terms in the tables above, an entry in `LIVE_FEEDS`, a parser in `liveCameraBuild.ts` with a test, and its address in the script's `SOURCES`.

## Switches in Tower

`features.map_cameras` off turns off both camera layers. `features.toll_traffic_cameras` off turns off live cameras, here and on a drive, and toll points. See [SUPABASE.md](SUPABASE.md).

## To do by a person

- Read [Transport for London's terms](https://tfl.gov.uk/corporate/terms-and-conditions/transport-data-service) once in a browser, above all the limit and the credit in the table. They mention registering as a developer. No key is needed for what Kova does, but [registering](https://api-portal.tfl.gov.uk/) Kova is the tidy thing to do.
