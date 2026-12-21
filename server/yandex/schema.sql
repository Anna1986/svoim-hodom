-- Separate, empty YDB database only. Never run on the Supabase projects.
CREATE TABLE travel_sync (
    scope_id Utf8 NOT NULL,
    row_id Utf8 NOT NULL,
    payload Utf8 NOT NULL,
    PRIMARY KEY (scope_id, row_id)
);
