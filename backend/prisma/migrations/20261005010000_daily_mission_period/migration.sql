-- Daily missions never reset: one UserMissions row per (user, mission) with a
-- one-shot completedAt meant a DAILY mission could be completed once ever.
ALTER TABLE "UserMissions" ADD COLUMN IF NOT EXISTS "periodStart" TIMESTAMP(3);
