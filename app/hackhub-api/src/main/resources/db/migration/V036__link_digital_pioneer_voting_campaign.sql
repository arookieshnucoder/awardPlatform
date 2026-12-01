-- Bind the original V020 campaign once. Ambiguous/edited installations can bind their confirmed UUID explicitly.
WITH original AS (
    SELECT (array_agg(id))[1] AS id FROM hackathons
    WHERE title = '2026 Digital Pioneer Award'
      AND description = 'Recognizing contributions in Customer Values, Innovation Breakthrough, and Collaboration to Win.'
    HAVING count(*) = 1
)
UPDATE award_events AS event
SET legacy_hackathon_id = original.id
FROM original
WHERE event.slug = 'bdcn-digital-pioneer-2026' AND event.entry_type = 'legacy'
  AND event.legacy_hackathon_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM award_events other WHERE other.legacy_hackathon_id = original.id);
