#!/usr/bin/env bash
# Trigger the canonical STEM production workflow, wait for its result,
# verify the exact project-path pages, and open the homepage only on success.
set -Eeuo pipefail

REPO="demtaiwo1-eng/demtaiwo1-eng.github.io"
WORKFLOW="stem-browser-recovery.yml"
BRANCH="main"
BASE_URL="https://demtaiwo1-eng.github.io/stem.github.io/"
ENGINEERING_URL="${BASE_URL}engineering-room.html"

for command in gh curl; do
  command -v "$command" >/dev/null 2>&1 || {
    echo "ERROR: Required command not found: $command" >&2
    exit 1
  }
done

gh auth status >/dev/null 2>&1 || {
  echo "ERROR: Authenticate GitHub CLI first: gh auth login" >&2
  exit 1
}

started_epoch="$(date -u +%s)"
echo "Dispatching STEM production deployment..."
gh workflow run "$WORKFLOW" --repo "$REPO" --ref "$BRANCH"

run_id=""
for attempt in $(seq 1 36); do
  run_id="$(gh run list --repo "$REPO" --workflow "$WORKFLOW" --branch "$BRANCH" --event workflow_dispatch --limit 10 --json databaseId,createdAt --jq '[.[] | select((.createdAt | fromdateiso8601) >= '"$started_epoch"')] | first | .databaseId // empty' 2>/dev/null || true)"
  if [[ -n "$run_id" ]]; then break; fi
  sleep 5
done

if [[ -z "$run_id" ]]; then
  echo "ERROR: GitHub did not expose the newly dispatched run." >&2
  exit 1
fi

echo "Watching production run $run_id..."
gh run watch "$run_id" --repo "$REPO" --exit-status

check_page() {
  local url="$1" marker="$2" tmp
  tmp="$(mktemp)"
  if ! curl --location --fail --silent --show-error \
      --connect-timeout 10 --max-time 30 "$url" -o "$tmp"; then
    rm -f "$tmp"
    return 1
  fi
  if ! grep -Fq "$marker" "$tmp"; then
    echo "ERROR: Expected content '$marker' not found at $url" >&2
    rm -f "$tmp"
    return 1
  fi
  rm -f "$tmp"
}

echo "Verifying the exact public homepage..."
check_page "$BASE_URL" "Upload your instrumentals" || {
  echo "ERROR: Homepage did not pass live verification; refusing to open it." >&2
  exit 1
}

echo "Verifying the exact Engineering Room page..."
check_page "$ENGINEERING_URL" "engineering-room-mount" || {
  echo "ERROR: Engineering Room did not pass live verification; refusing to open it." >&2
  exit 1
}

echo
echo "STEM deployment and live-page verification passed."
echo "Homepage: $BASE_URL"
echo "Engineering Room: $ENGINEERING_URL"

if command -v termux-open-url >/dev/null 2>&1; then
  termux-open-url "$BASE_URL"
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$BASE_URL"
elif command -v open >/dev/null 2>&1; then
  open "$BASE_URL"
else
  echo "No desktop/Termux opener found. Open this verified URL manually: $BASE_URL"
fi
