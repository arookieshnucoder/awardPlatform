CREATE TABLE award_event_voting_roster (
    event_id uuid NOT NULL REFERENCES award_events(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    email varchar(255),
    nt varchar(64),
    display_name varchar(255) NOT NULL,
    department varchar(255) NOT NULL DEFAULT '',
    weight smallint NOT NULL CHECK (weight IN (1, 2)),
    PRIMARY KEY (event_id, id),
    CHECK (email IS NOT NULL OR nt IS NOT NULL)
);

CREATE INDEX award_event_voting_roster_email ON award_event_voting_roster (event_id, email) WHERE email IS NOT NULL;
CREATE INDEX award_event_voting_roster_nt ON award_event_voting_roster (event_id, nt) WHERE nt IS NOT NULL;

ALTER TABLE award_votes ADD COLUMN weight smallint NOT NULL DEFAULT 1 CHECK (weight IN (1, 2));
