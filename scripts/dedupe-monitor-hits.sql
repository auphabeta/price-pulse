-- Deduplicate monitor_hits before applying the unique index on (user_uid, task_id, external_id).
-- Keeps the newest row (by captured_at DESC, id DESC) for each (user_uid, task_id, external_id).

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY user_uid, task_id, external_id
      ORDER BY captured_at DESC, id DESC
    ) AS rn
  FROM monitor_hits
)
DELETE FROM monitor_hits
WHERE id IN (
  SELECT id FROM ranked WHERE rn > 1
);
