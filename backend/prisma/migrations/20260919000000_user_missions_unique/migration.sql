-- Collapse any duplicate (userId, missionId) rows that the old find-then-create
-- race in routes/telemetry.ts may already have produced, before adding the
-- unique index. Keeps the row with the most progress (ties broken by lowest
-- id) and folds the others away, preserving an earned completion if any
-- duplicate had one.
WITH ranked AS (
  SELECT
    id,
    "userId",
    "missionId",
    progress,
    "completedAt",
    ROW_NUMBER() OVER (
      PARTITION BY "userId", "missionId"
      ORDER BY progress DESC, id ASC
    ) AS rn
  FROM "UserMissions"
),
survivors AS (
  SELECT
    r."userId",
    r."missionId",
    MIN(r.id) FILTER (WHERE r.rn = 1) AS keep_id,
    MAX(r.progress) AS max_progress,
    MIN(r."completedAt") AS first_completed_at
  FROM ranked r
  GROUP BY r."userId", r."missionId"
  HAVING COUNT(*) > 1
)
UPDATE "UserMissions" um
SET
  progress = s.max_progress,
  "completedAt" = COALESCE(um."completedAt", s.first_completed_at)
FROM survivors s
WHERE um.id = s.keep_id;

DELETE FROM "UserMissions" um
USING (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY "userId", "missionId"
      ORDER BY progress DESC, id ASC
    ) AS rn
  FROM "UserMissions"
) dupes
WHERE um.id = dupes.id
  AND dupes.rn > 1;

-- CreateIndex
CREATE UNIQUE INDEX "UserMissions_userId_missionId_key"
  ON "UserMissions"("userId", "missionId");
