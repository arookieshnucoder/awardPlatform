ALTER TABLE sso_identities ADD COLUMN nt varchar(64), ADD COLUMN award_department varchar(255);
CREATE INDEX sso_identities_nt_idx ON sso_identities(nt) WHERE nt IS NOT NULL;

ALTER TABLE award_event_members ADD COLUMN nt varchar(64);
-- Imported employee rows use email (or a personnel number when email is missing).
-- NT-only rows represent the disciplinary manager independently of employee membership.
ALTER TABLE award_event_members DROP CONSTRAINT award_event_members_check,
    ADD CONSTRAINT award_event_members_identity_check CHECK (
        (profile_id IS NOT NULL AND roster_id IS NULL AND roster_email IS NULL AND roster_name IS NULL AND nt IS NULL)
        OR (profile_id IS NULL AND roster_id IS NOT NULL AND roster_name IS NOT NULL AND NOT is_admin AND (
            (nt IS NULL AND (roster_email IS NOT NULL OR personnel_number IS NOT NULL))
            OR (nt IS NOT NULL AND roster_email IS NULL AND is_hod AND NOT can_nominate AND NOT can_vote)
        ))
    ),
    ADD UNIQUE (event_id, nt);

CREATE UNIQUE INDEX award_event_members_no_email_personnel_idx
    ON award_event_members(event_id, personnel_number)
    WHERE roster_id IS NOT NULL AND roster_email IS NULL AND nt IS NULL;
