-- V036 used the original description. Installations that edited it can still
-- bind a uniquely titled campaign without modifying any legacy award records.
WITH original AS (
    SELECT (array_agg(id))[1] AS id
    FROM public.hackathons
    WHERE title = '2026 Digital Pioneer Award'
    HAVING count(*) = 1
)
UPDATE public.award_events AS event
SET legacy_hackathon_id = original.id
FROM original
WHERE event.slug = 'bdcn-digital-pioneer-2026'
  AND event.entry_type = 'legacy'
  AND event.legacy_hackathon_id IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM public.award_events other WHERE other.legacy_hackathon_id = original.id
  );
