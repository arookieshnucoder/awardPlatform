CREATE UNIQUE INDEX award_nominations_active_type_slot
    ON award_nominations (event_id, submitter_id, nomination_type)
    WHERE NOT deleted;

ALTER TABLE award_nominations
    DROP CONSTRAINT award_nominations_event_id_submitter_id_nomination_type_key;
