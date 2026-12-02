CREATE TABLE award_votes (
    event_id uuid NOT NULL,
    voter_id uuid NOT NULL REFERENCES profiles(id),
    nomination_id uuid NOT NULL,
    pool_key text NOT NULL,
    same_department boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, voter_id, nomination_id),
    FOREIGN KEY (event_id, nomination_id) REFERENCES award_nominations(event_id, id)
);

CREATE INDEX award_votes_voter_pool ON award_votes(event_id, voter_id, pool_key);
CREATE INDEX award_votes_by_candidate ON award_votes(event_id, nomination_id);

CREATE TABLE award_evaluations (
    event_id uuid NOT NULL,
    scorer_id uuid NOT NULL REFERENCES profiles(id),
    nomination_id uuid NOT NULL,
    scores integer[] NOT NULL CHECK (
        cardinality(scores) BETWEEN 1 AND 20 AND array_position(scores, NULL) IS NULL
        AND 1 <= ALL(scores) AND 10 >= ALL(scores)
    ),
    comment text NOT NULL DEFAULT '' CHECK (length(comment) <= 3000),
    weighted_total numeric(4,2) NOT NULL CHECK (weighted_total BETWEEN 1 AND 10),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, nomination_id, scorer_id),
    FOREIGN KEY (event_id, nomination_id) REFERENCES award_nominations(event_id, id)
);
