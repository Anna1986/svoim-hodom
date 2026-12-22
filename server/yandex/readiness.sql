-- Optional aggregate preflight on the source Postgres database.
-- No emails, UUIDs, object names, payloads, hashes or tokens are returned.
SELECT
  (SELECT count(*) FROM auth.users) AS accounts,
  (SELECT count(*) FROM auth.users WHERE email_confirmed_at IS NULL) AS unconfirmed,
  (SELECT count(*) FROM storage.objects WHERE bucket_id = 'files') AS files,
  (SELECT count(*) FROM storage.objects WHERE bucket_id = 'files'
    AND (metadata->>'size' IS NULL OR (metadata->>'size')::bigint > 1835008)) AS check_file_size,
  count(*) AS total_records,
  count(*) FILTER (WHERE kind NOT IN ('trip','item')) AS outside_trip_api,
  count(*) FILTER (WHERE deleted) AS tombstones,
  count(*) FILTER (WHERE NOT deleted AND kind IN ('trip','item')
    AND octet_length(data::text) > 32768) AS check_record_size,
  count(*) FILTER (WHERE NOT deleted AND kind = 'trip'
    AND (data::jsonb ? 'planningOrderId' OR data::jsonb ? 'planningDraft')) AS planning_trips,
  count(*) FILTER (WHERE NOT deleted AND kind = 'item'
    AND (trip_id IS NULL OR data->>'tripId' IS DISTINCT FROM trip_id::text)) AS check_parent
FROM public.records;
