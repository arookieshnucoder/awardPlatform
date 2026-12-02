ALTER TABLE award_nominations
    ADD COLUMN deleted boolean NOT NULL DEFAULT false,
    ADD COLUMN deleteby varchar(320),
    ADD CONSTRAINT award_nominations_delete_actor CHECK (deleted = (deleteby IS NOT NULL));
