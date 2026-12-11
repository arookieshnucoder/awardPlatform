CREATE TABLE bd_scoring_shortlists (
    hackathon_id uuid NOT NULL REFERENCES hackathons(id),
    pool text NOT NULL CHECK (pool IN ('Individual', 'Customer Values', 'Innovation Breakthrough', 'Collaboration to Win')),
    places integer NOT NULL CHECK (places > 0),
    nomination_ids uuid[] NOT NULL,
    PRIMARY KEY (hackathon_id, pool)
);
