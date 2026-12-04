ALTER TABLE award_nominations ADD COLUMN single_submission_slot boolean NOT NULL DEFAULT true;

DROP INDEX award_nominations_active_type_slot;
CREATE UNIQUE INDEX award_nominations_active_type_slot
    ON award_nominations (event_id, submitter_id, nomination_type)
    WHERE NOT deleted AND single_submission_slot;

CREATE INDEX award_nominations_active_submitter
    ON award_nominations (event_id, submitter_id, updated_at DESC, id)
    WHERE NOT deleted;
