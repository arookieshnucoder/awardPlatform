-- Roles belong to one configured event. The creator remains its accountable owner.
CREATE TABLE award_event_members (
    event_id uuid NOT NULL REFERENCES award_events(id) ON DELETE CASCADE,
    profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    department text NOT NULL DEFAULT '',
    hod_id uuid,
    can_nominate boolean NOT NULL DEFAULT false,
    can_vote boolean NOT NULL DEFAULT false,
    can_score boolean NOT NULL DEFAULT false,
    is_admin boolean NOT NULL DEFAULT false,
    is_hod boolean NOT NULL DEFAULT false,
    PRIMARY KEY (event_id, profile_id),
    FOREIGN KEY (event_id, hod_id) REFERENCES award_event_members(event_id, profile_id) ON DELETE SET NULL (hod_id),
    CHECK (profile_id IS DISTINCT FROM hod_id)
);
CREATE INDEX award_event_members_by_profile ON award_event_members(profile_id, event_id);
CREATE INDEX award_event_members_by_hod ON award_event_members(event_id, hod_id) WHERE hod_id IS NOT NULL;
