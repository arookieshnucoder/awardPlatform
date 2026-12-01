CREATE TABLE award_nominations (
    event_id uuid NOT NULL REFERENCES award_events(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    config_version integer NOT NULL,
    submitter_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
    submitter_name text NOT NULL,
    department text,
    hod_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
    nomination_type text NOT NULL CHECK (nomination_type IN ('team', 'individual')),
    track_id text NOT NULL,
    title varchar(200) NOT NULL,
    answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
    member_names jsonb NOT NULL CHECK (jsonb_typeof(member_names) = 'object'),
    file_names jsonb NOT NULL CHECK (jsonb_typeof(file_names) = 'object'),
    status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    revision integer NOT NULL CHECK (revision >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, id),
    UNIQUE (event_id, submitter_id, nomination_type),
    FOREIGN KEY (event_id, config_version) REFERENCES award_event_versions(event_id, version),
    CHECK (submitter_id <> hod_id)
);

CREATE INDEX award_nominations_hod ON award_nominations(event_id, hod_id, updated_at DESC);
CREATE INDEX award_nominations_candidates ON award_nominations(event_id, nomination_type, track_id) WHERE status = 'approved';

CREATE TABLE award_nomination_history (
    event_id uuid NOT NULL,
    nomination_id uuid NOT NULL,
    revision integer NOT NULL,
    status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    actor_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
    comment text,
    submitted_snapshot jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, nomination_id, revision, status),
    FOREIGN KEY (event_id, nomination_id) REFERENCES award_nominations(event_id, id) ON DELETE CASCADE,
    CHECK ((status = 'pending') = (submitted_snapshot IS NOT NULL))
);
CREATE UNIQUE INDEX award_nomination_one_decision ON award_nomination_history(event_id, nomination_id, revision)
    WHERE status <> 'pending';

CREATE TABLE award_nomination_files (
    event_id uuid NOT NULL REFERENCES award_events(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    owner_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
    nomination_type text NOT NULL CHECK (nomination_type IN ('team', 'individual')),
    field_key text NOT NULL,
    display_name varchar(255) NOT NULL,
    object_key text NOT NULL UNIQUE,
    PRIMARY KEY (event_id, id)
);
