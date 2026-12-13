#!/usr/bin/env bash
# Disposable PostgreSQL, no network/ports/production credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
docker run -d --rm --name public-v2-qa --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null
trap 'docker stop public-v2-qa >/dev/null' EXIT
for attempt in $(seq 1 30); do
 if docker exec public-v2-qa pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
 sleep 1
done
psql_qa() { docker exec -i public-v2-qa psql -h 127.0.0.1 -X -U postgres -v ON_ERROR_STOP=1 "$@"; }
printf '%s\n' 'create role anon; create role authenticated; create role service_role bypassrls;' | psql_qa
psql_qa < tests/fixtures/public-share-baseline.sql
psql_qa < tests/fixtures/public-share-event-baseline.sql
psql_qa < supabase/migrations/20261116_event_members.sql
# Restore the canonical profile lookups overwritten by the historical event RPC.
python3 - <<'PY' | psql_qa
from pathlib import Path
s=Path('supabase/migrations/20261210054809_participant_profiles.sql').read_text()
print(s[s.index('-- Update existing guarded RPCs'):])
PY
psql_qa < supabase/migrations/20261213101920_public_share_v2_closed.sql
psql_qa < supabase/migrations/20261213102008_neutral_invitation_previews.sql
for suite in profiles planning_orders event_members public_share_v2; do
 psql_qa < "supabase/tests/$suite.sql"
 printf 'PASS SQL suite: %s\n' "$suite"
done
node --test tests/public-share.integration.mjs
