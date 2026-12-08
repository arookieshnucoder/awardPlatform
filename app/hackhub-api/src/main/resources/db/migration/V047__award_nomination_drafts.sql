CREATE TABLE award_nomination_drafts (
    event_id uuid NOT NULL REFERENCES award_events(id) ON DELETE CASCADE,
    submitter_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    nomination_type text NOT NULL CHECK (nomination_type IN ('team', 'individual')),
    source_id uuid,
    source_revision integer CHECK (source_revision >= 1),
    config_version integer NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE NULLS NOT DISTINCT (event_id, submitter_id, nomination_type, source_id, source_revision),
    FOREIGN KEY (event_id, config_version) REFERENCES award_event_versions(event_id, version),
    FOREIGN KEY (event_id, source_id) REFERENCES award_nominations(event_id, id) ON DELETE CASCADE,
    CHECK ((source_id IS NULL) = (source_revision IS NULL))
);
