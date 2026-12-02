-- Manual memberships remain tied to a profile. Workbook identities exist independently of login.
ALTER TABLE award_event_members
    DROP CONSTRAINT award_event_members_event_id_hod_id_fkey,
    DROP CONSTRAINT award_event_members_pkey,
    DROP CONSTRAINT award_event_members_check,
    ALTER COLUMN profile_id DROP NOT NULL,
    ADD COLUMN roster_id uuid,
    ADD COLUMN roster_email text,
    ADD COLUMN roster_name text,
    ADD COLUMN allow_self_approval boolean NOT NULL DEFAULT false;
ALTER TABLE award_event_members
    ADD COLUMN member_key uuid GENERATED ALWAYS AS (coalesce(profile_id, roster_id)) STORED;
ALTER TABLE award_event_members
    ADD PRIMARY KEY (event_id, member_key),
    ADD UNIQUE (event_id, roster_email),
    ADD CHECK ((profile_id IS NOT NULL AND roster_id IS NULL AND roster_email IS NULL AND roster_name IS NULL)
        OR (profile_id IS NULL AND roster_id IS NOT NULL AND roster_email IS NOT NULL AND roster_name IS NOT NULL AND NOT is_admin)),
    ADD CHECK (NOT allow_self_approval OR roster_id IS NOT NULL),
    ADD CHECK (member_key IS DISTINCT FROM hod_id OR allow_self_approval),
    ADD FOREIGN KEY (event_id,hod_id) REFERENCES award_event_members(event_id,member_key) ON DELETE SET NULL (hod_id);
-- A submission can archive the assigned workbook HoD before that HoD's first SSO login.
ALTER TABLE award_nominations
    ADD COLUMN roster_hod_id uuid,
    ADD FOREIGN KEY (event_id,roster_hod_id) REFERENCES award_event_members(event_id,member_key),
    ADD CHECK (hod_id IS NULL OR roster_hod_id IS NULL);
CREATE INDEX award_nominations_roster_hod ON award_nominations(event_id,roster_hod_id)
    WHERE roster_hod_id IS NOT NULL;
