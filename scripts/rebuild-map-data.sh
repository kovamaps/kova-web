#!/usr/bin/env bash
# Fetches the map's published data again and rebuilds public/cameras, transit, buses and venues.
#
#   npm run data:rebuild                      everything
#   npm run data:rebuild -- transit buses     only those parts
#   npm run data:rebuild -- transit --only=paris,chicago
#                                             only those cities (or venues)
#   MAP_DATA=~/answers npm run data:rebuild   keep the answers there
#
# The answers go to a folder named for the day, and what is there isn't asked for again: run it again
# after a busy server cut it short. What still couldn't be fetched keeps the file it has, the other
# parts are built all the same, and the script ends with 2. Nothing is committed: review the diff.
set -euo pipefail
cd "$(dirname "$0")/.."

all=(cameras transit buses venues)
parts=() only=()
for a in "$@"; do
  case $a in --only=*) only=("$a") ;; *) parts+=("$a") ;; esac
done
[ ${#parts[@]} -gt 0 ] || parts=("${all[@]}")
for p in "${parts[@]}"; do
  case " ${all[*]} " in *" $p "*) ;; *) echo "Unknown part: $p (${all[*]})" >&2; exit 1 ;; esac
done
tmp="${TMPDIR:-/tmp}"
folder="${MAP_DATA:-${tmp%/}/kova-map-data-$(date +%F)}"
mkdir -p "$folder"
echo "Answers: $folder"

short=0
node scripts/fetch-map-data.mjs "$folder" "${parts[@]}" ${only[@]+"${only[@]}"} || { [ $? -eq 2 ] && short=2 || exit 1; }

# 2 from a builder: it kept what is published for want of an answer. Anything else is a fault, and stops here.
build() { npx vite-node "$1" "$folder" || { [ $? -eq 2 ] && short=2 || exit 1; }; }

tests=()
for p in "${parts[@]}"; do
  echo "== build $p"
  case $p in
    cameras) build scripts/build-road-cameras.ts; tests+=(src/lib/camera) ;;
    transit) build scripts/build-transit.ts; tests+=(src/lib/transit) ;;
    buses) build scripts/build-buses.ts; tests+=(src/lib/buses) ;;
    venues) build scripts/build-venue-plans.ts; tests+=(src/lib/venuePlan) ;;
  esac
done
npx vitest run "${tests[@]}"
[ $short -eq 0 ] || echo "Not everything was fetched (listed above). Run this again to go on from here." >&2
exit $short
