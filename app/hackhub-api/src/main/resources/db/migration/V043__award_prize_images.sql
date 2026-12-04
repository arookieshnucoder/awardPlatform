ALTER TABLE award_event_images
    DROP CONSTRAINT award_event_images_purpose_check,
    ADD CONSTRAINT award_event_images_purpose_check CHECK (purpose IN ('cover', 'background', 'prize'));
