ALTER TABLE award_events
    ADD COLUMN deleted boolean NOT NULL DEFAULT false,
    ADD COLUMN deleteby varchar(320),
    ADD CONSTRAINT award_events_delete_actor CHECK (deleted = (deleteby IS NOT NULL)),
    ADD CONSTRAINT award_events_delete_draft_only CHECK (NOT deleted OR (entry_type = 'configured' AND published_at IS NULL));
