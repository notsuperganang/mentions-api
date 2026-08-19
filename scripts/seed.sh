#!/usr/bin/env bash
# Posts seed_mentions.json to the bulk ingest endpoint.
# Usage: ./scripts/seed.sh [base_url]   (default http://localhost:3000)
set -euo pipefail

BASE_URL="${1:-http://localhost:3000}"
SEED_FILE="$(dirname "$0")/../seed_mentions.json"

curl -sS -X POST "$BASE_URL/internal/mentions/bulk" \
  -H "Content-Type: application/json" \
  --data-binary "@$SEED_FILE"
echo
