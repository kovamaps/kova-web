# Google and MTA production rollout

Target `fbumdslhguoytlhlrkyr`, function `google`, branch `sec/hardening`.
Wait for fresh Astra, Hydrogen and Opus 5.5 reviews of the same revision, each at least 9/10.
Record the approved SHA and previous function revision for rollback. Use `npx supabase login`
or a securely injected `SUPABASE_ACCESS_TOKEN` for an authorized account. Confirm project access
and migration history before changes. Keep tracing, verbose HTTP output and credential logging off.

## 1. Apply only two migrations

Production already records google_proxy_cache_and_limits as **20261130041853**.
Skip local 20261128120000. Do not use an unfiltered db push or the general rollout in google-cost.md.
Check that google_counters has bucket (text primary key), count (integer), expires_at (timestamptz)
and google_cache has expires_at. Check existing function signatures and dependencies first.
Use the project's migration runner with only these files selected, in order, recording each version
in migration history. Skip an already applied version and stop on any error.

1. [20261205120000_google_proxy_buckets.sql](../supabase/migrations/20261205120000_google_proxy_buckets.sql)
2. [20261205160000_google_row_helpers_revoke.sql](../supabase/migrations/20261205160000_google_row_helpers_revoke.sql)

The SQL uses object names, independent of the baseline timestamp. It replaces compatible functions,
retains old RPCs and spend rows, and repeats grants and revokes safely. No table rewrite or data
copy occurs. The minute RPC prunes expired rows at runtime. The first file drops an obsolete
google_carry_legacy_spend() if present. Stop if still used, if dependencies exist or signatures
conflict. Never cascade. Run both consecutively to close helper access. Confirm service_role can
execute google_take_minute, google_fits, google_reserve, google_release and google_charge, and
anon and authenticated cannot execute those or google_row and google_row_rank. New caller buckets
start fresh on cutover day while the global daily counter carries over.

## 2. Configure function secrets

Use the secure project secret editor. Preserve existing unrelated settings and never commit
values. Confirm the local build 87 Secrets.xcconfig belongs to this project.

- Copy GOOGLE_PLACES_API_KEY from build 87 into GOOGLE_API_KEY. Verify Places API (New)
  and Routes permissions and the IOS_BUNDLE_ID restriction. Copy MTA_BUS_TIME_API_KEY from
  the same build into MTA_BUS_TIME_API_KEY.
- Generate GOOGLE_BUCKET_SECRET once with a cryptographic password generator (32 random bytes
  encoded as hex). Preserve a valid existing secret to avoid resetting caller buckets and tickets.
- Set GOOGLE_IP_HEADER to the verified client IP header overwritten by this Supabase ingress.
  Check cf-connecting-ip first. Accept it only with evidence from the same ingress that caller
  input cannot change it and distinct networks produce distinct buckets. For x-forwarded-for
  the handler takes the last entry. If no trusted header is established, leave it unset during
  a planned fail-closed maintenance window, probe immediately after deploy, pin the passing
  header and repeat the probe. Expect 503s until pinned. Never guess from the provider name.
- Include the shipped iOS Secrets.xcconfig SUPABASE_ANON_KEY in **KOVA_PUBLIC_KEYS**.
  Use a comma-separated list of raw public keys, no quotes, JSON or Bearer prefix. Preserve
  other active clients. This app uses a publishable key. The function also accepts platform
  SUPABASE_PUBLISHABLE_KEYS (named JSON dictionary), SUPABASE_PUBLISHABLE_KEY and SUPABASE_ANON_KEY.
  Never include private or service credentials. Confirm SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
  are injected. Check ALLOWED_ORIGINS for web clients. GEMINI_API_KEY is optional for Gemini.
- Keep GOOGLE_IP_UNPINNED_OK and GOOGLE_DISABLED unset. Retain reviewed budget and rate limits.

## 3. Disable gateway JWT verification for google only

Confirm [config.toml](../supabase/config.toml) has verify_jwt disabled under functions.google.
The deploy flag below applies this setting. The handler checks public keys and verifies user
tokens with Supabase Auth.

## 4. Deploy the approved branch

From a clean sec/hardening checkout confirm HEAD matches the reviewed SHA and origin/sec/hardening.
Run only after the gates above pass.

```bash
npx supabase functions deploy google --project-ref fbumdslhguoytlhlrkyr --no-verify-jwt
```

Run [the IP probe](../scripts/check-ip-header.sh) with the shipped public key as its argument
from two networks. Require PASS, the pinned source, stable tags under forged headers and
different baseline tags across networks. Follow [the probe instructions](google-cost.md)
if a check fails. Stop before billed tests until verified.

## 5. Smoke-test every route

Use Bash with jq and curl. Inject IOS_PUBLIC_KEY from the shipped SUPABASE_ANON_KEY securely.
The tests incur upstream calls. Use a current non-anonymous test session in USER_TOKEN for
the final two calls. Keep responses in memory and never forward credentials through redirects.

```bash
set -euo pipefail
set +x
base=https://fbumdslhguoytlhlrkyr.supabase.co/functions/v1/google
install=$(uuidgen | tr '[:upper:]' '[:lower:]')
bearer=${IOS_PUBLIC_KEY:?}
call() {
  local path=$1
  shift
  printf 'apikey: %s\nAuthorization: Bearer %s\n' "$IOS_PUBLIC_KEY" "$bearer" |
    curl -q -fsS --max-time 40 -H @- -H "x-kova-install: $install" -H 'x-kova-platform: ios' \
      -H 'Content-Type: application/json' -w "%{stderr}$path %{http_code}\n" "$base/$path" "$@"
}
post() { call "$1" --data "$2"; }
a='{"latitude":40.7527,"longitude":-73.9772}'
b='{"latitude":40.758,"longitude":-73.9855}'
old=$(post places/search '{"query":"Grand Central Terminal NYC"}')
ref=$(jq -er '.places[0].photos[0].name' <<<"$old")
test "$(call places/photo -G --data-urlencode "name=$ref" -d maxWidth=800 -o /dev/null -w '%{http_code}')" = 302
post places/list '{"query":"coffee in Manhattan"}' | jq -e '.places | length > 0' >/dev/null
post places/nearby '{"latitude":40.7527,"longitude":-73.9772,"radius":500,"types":["cafe"]}' | jq -e '.places | length > 0' >/dev/null
post places/autocomplete '{"input":"Grand Central Terminal"}' | jq -e '.suggestions | length > 0' >/dev/null
id=$(post places/textsearch '{"textQuery":"Grand Central Terminal NYC","fieldMask":"places.id"}' | jq -er '.places[0].id')
post places/details "$(jq -nc --arg id "$id" '{placeId:$id,fieldMask:"id,displayName,photos"}')" | jq -e --arg id "$id" '.id == $id' >/dev/null
post places/nearbysearch '{"includedTypes":["cafe"],"fieldMask":"places.id,places.displayName","maxResultCount":5,"rankPreference":"POPULARITY","locationRestriction":{"circle":{"center":{"latitude":40.7527,"longitude":-73.9772},"radius":500}}}' | jq -e '.places | length > 0' >/dev/null
post transit "$(jq -nc --argjson a "$a" --argjson b "$b" '{origin:$a,destination:$b}')" | jq -e '.routes | length > 0' >/dev/null
for mode in TRANSIT BICYCLE; do
  body=$(jq -nc --argjson a "$a" --argjson b "$b" --arg m "$mode" '{origin:{location:{latLng:$a}},destination:{location:{latLng:$b}},travelMode:$m,computeAlternativeRoutes:true,fieldMask:"routes.duration"} + (if $m=="BICYCLE" then {polylineQuality:"HIGH_QUALITY"} else {} end)')
  post routes "$body" | jq -e '.routes[0].duration' >/dev/null
done
post mta/bus-arrivals '{"line":"M15+","stopId":"308209","maxVisits":4}' | jq -e '.ServiceDelivery // .Siri' >/dev/null
call nyc/cameras | jq -e 'length > 0' >/dev/null
bearer=${USER_TOKEN:?}
post photo-ticket '{}' | jq -e '.ticket' >/dev/null
post gemini '{"model":"gemini-3.8-flash","contents":[{"role":"user","parts":[{"text":"Reply OK"}]}]}' | jq -e '.candidates[0]' >/dev/null
```

Expect 200 for JSON and 302 for photos. If Gemini is intentionally unconfigured, expect only
its signed-in call to return generic 500. Empty transit results can depend on service hours.
Retry with an active route. Check a current served bus stop for live visits. On regression stop
rollout, restore the previous function revision and retain the backward-compatible migrations.
