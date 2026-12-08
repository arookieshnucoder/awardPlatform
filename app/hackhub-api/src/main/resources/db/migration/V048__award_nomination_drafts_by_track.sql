ALTER TABLE award_nomination_drafts ADD COLUMN track_id text;

UPDATE award_nomination_drafts
SET track_id = nullif(payload->>'trackId', '')
WHERE source_id IS NULL AND jsonb_typeof(payload->'trackId') = 'string';

ALTER TABLE award_nomination_drafts
    DROP CONSTRAINT award_nomination_drafts_event_id_submitter_id_nomination_ty_key,
    ADD CONSTRAINT award_nomination_drafts_scope_key
        UNIQUE NULLS NOT DISTINCT (event_id, submitter_id, nomination_type, track_id, source_id, source_revision);
