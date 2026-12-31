# Google proxy contract

The contract for every other route of the `google` edge function (headers, sessions, field
allowlists, status codes and limits) is next to the code:
[`supabase/functions/google/README.md`](../supabase/functions/google/README.md). Prices and rollout
are in [`google-cost.md`](google-cost.md). This page is the bus route's.

## `POST /mta/bus-arrivals` (MTA Bus Time, not Google)

The next buses at one stop of one line, and where each one is, so the apps need no MTA key: the
server holds `MTA_BUS_TIME_API_KEY`.

Send the project's public key in `apikey`, as on every route. A session is optional.

### Request

```json
{ "line": "M15", "stopId": "MTA_401706", "maxVisits": 4 }
```

| Field | |
|---|---|
| `line` | A bus route: `M15`, `Bx12+`, `SIM1C`. Select Bus Service works as `M15+`, Bus Time's own name, or as `M15-SBS`. |
| `stopId` | The Bus Time stop code, with or without `MTA_`. |
| `maxVisits` | Optional, 1 to 10. Default 4. |
| `operator` | Optional. `MTA NYCT` (default), or `MTABC` for MTA Bus Company routes. |

Any other field is a 400.

### Reply

**200** with Bus Time's SIRI v2 JSON, cut down to the fields below. Names and nesting are Bus
Time's, so a parser written for Bus Time reads it unchanged.

```json
{ "Siri": { "ServiceDelivery": {
  "ResponseTimestamp": "2026-12-31T00:57:07.685-05:00",
  "StopMonitoringDelivery": [ {
    "ResponseTimestamp": "2026-12-31T00:57:07.685-05:00",
    "MonitoredStopVisit": [ {
      "RecordedAtTime": "2026-12-31T00:56:43.000-05:00",
      "MonitoredVehicleJourney": {
        "PublishedLineName": ["M15"],
        "DirectionRef": "0",
        "OriginRef": "MTA_405083",
        "DestinationRef": "MTA_803054",
        "DestinationName": ["EAST HARLEM 125 ST via 1 AV"],
        "Monitored": true,
        "VehicleRef": "MTA NYCT_5329",
        "VehicleLocation": { "Latitude": 40.702022, "Longitude": -74.012738 },
        "Bearing": 104.57422,
        "ProgressStatus": ["layover"],
        "MonitoredCall": {
          "ExpectedArrivalTime": "2026-12-31T01:36:42.187-05:00",
          "AimedArrivalTime": "2027-01-01T01:36:30.719-05:00",
          "NumberOfStopsAway": 36,
          "Extensions": { "Distances": { "StopsFromCall": 36 } }
        }
      }
    } ]
  } ]
} } }
```

**Every field can be missing.** One Bus Time leaves out, or sends in an unexpected shape, is left
out; it is never `null`. Values are passed on as sent.

| Field | Meaning |
|---|---|
| `RecordedAtTime` | When the bus last reported, ISO 8601. An answer can be 30 s old, so check this before drawing a bus. |
| `VehicleRef` | The bus. The same id in each answer. |
| `VehicleLocation` | Sent only with both coordinates, as numbers. |
| `Bearing` | Degrees **anticlockwise from east**, Bus Time's convention. Not a compass heading: that is `(90 - Bearing + 360) % 360`. |
| `Monitored` | `false`: the bus isn't being tracked. |
| `DirectionRef` | `"0"` or `"1"`. |
| `ProgressStatus` | A list in SIRI v2, a string in v1; read both. `prevTrip`: still finishing the trip before, often on another street. `layover`: waiting to start. One text can hold several, joined by commas: `["layover,prevTrip"]` is one entry with both, in either order. Split each entry on `,` instead of comparing it whole. Missing for a bus on its way. |
| `PublishedLineName`, `DestinationName` | A list in v2, a string in v1. |
| `NumberOfStopsAway` | Stops left before this one. `Extensions.Distances.StopsFromCall` repeats it for app builds that read only that. |
| `AimedArrivalTime` | The timetable's time. Bus Time sometimes gives it the wrong day, as above; prefer `ExpectedArrivalTime`. |
| `ErrorCondition` | On a delivery, Bus Time's complaint (`Description`, `OtherError.ErrorText`), such as "No such route". The status is still 200. |

- A visit with neither a time nor a location is dropped. One with a location and no time is sent.
- A stop with no buses due has an empty `MonitoredStopVisit`.

**Recorded sample.** `supabase/functions/google/fixtures/bus-arrivals-m15.json` is this reply for a
real M15 stop, with buses on their way, on layover and on their previous trip. It is made from the
raw Bus Time reply beside it (`bustime-m15.json`), and a test checks the two against each other.
Tests that use it need a fixed clock.

### Freshness

Answers are shared between callers for 30 s, per line and stop (and `maxVisits`), counted from
when Bus Time was asked. `Cache-Control: private, max-age` is what is left of those 30 s, so a
caller's own HTTP cache doesn't add to them. An app that keeps an answer itself adds that time on
top, so judge a bus by `RecordedAtTime`. Bus Time asks not to be polled more often than that.

A failed call to Bus Time is shared too, for 10 s: the same line, stop and `maxVisits` answers 502 at
once, without asking again. The 502 itself is `no-store`.

### Errors

The app keeps its scheduled times on any of these.

| Status | When |
|---|---|
| 400 | The request is malformed. |
| 401, 403 | Wrong `apikey`, a session that isn't valid, or a browser origin that isn't allowed. |
| 429, `Retry-After: 60` | Over the function's usual minute limits (per network, per user), or this network is over `GOOGLE_BUS_IP_PER_MINUTE` for answers that aren't shared ones. |
| 429, `limit: "bus"` | This network is over `GOOGLE_BUS_IP_DAILY` for the UTC day (shared answers count). `Retry-After` runs to UTC midnight. |
| 502 | Bus Time is down, refused the key, or didn't answer with SIRI. |
| 503 | No `MTA_BUS_TIME_API_KEY` on the server, limits can't be checked, `GOOGLE_IP_HEADER` isn't pinned, or all callers together are over `GOOGLE_BUS_UPSTREAM_PER_MINUTE` (`Retry-After: 60`) or `GOOGLE_BUS_UPSTREAM_DAILY` (until UTC midnight). |

`GOOGLE_DISABLED` and a missing `GOOGLE_API_KEY` don't stop this route, and it spends no Google budget.

The MTA key goes only into the request to Bus Time. It is never logged, and a reply that contained
it would be refused with a 502. When Bus Time fails, the log gets its status code and one word for
the kind of failure (`http`, `timeout`, `network`, `unreadable`, `not-siri` or `quoted-key`), nothing else.
