CREATE TABLE award_event_creators (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    nt varchar(64) UNIQUE CHECK (nt ~ '^[a-z0-9._-]+$'),
    email varchar(255) UNIQUE CHECK (
        email = lower(email) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    ),
    CHECK (nt IS NOT NULL OR email IS NOT NULL)
);
