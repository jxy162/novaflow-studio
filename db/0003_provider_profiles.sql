-- Provider profiles: default switching, categories, notes and ordering
ALTER TABLE providers ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS notes text NOT NULL DEFAULT '';
ALTER TABLE providers ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'custom';
ALTER TABLE providers ADD COLUMN IF NOT EXISTS sort_index integer;

WITH ordered AS (
  SELECT id, row_number() OVER (ORDER BY created_at, id) - 1 AS idx
    FROM providers
)
UPDATE providers p
   SET sort_index = o.idx,
       category = CASE
         WHEN p.kind IN ('fal', 'replicate', 'runway') THEN 'official'
         ELSE 'custom'
       END
  FROM ordered o
 WHERE p.id = o.id AND (p.sort_index IS NULL OR p.category = 'custom');

UPDATE providers
   SET is_default = true
 WHERE id = (SELECT id FROM providers ORDER BY COALESCE(sort_index, 999999), created_at, id LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM providers WHERE is_default = true);

CREATE UNIQUE INDEX IF NOT EXISTS providers_single_default_idx
  ON providers ((is_default))
  WHERE is_default = true;
CREATE INDEX IF NOT EXISTS providers_sort_idx ON providers (sort_index, created_at);