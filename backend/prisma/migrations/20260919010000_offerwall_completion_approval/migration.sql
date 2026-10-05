-- Offerwall completions now require operator approval before paying out.
ALTER TABLE "OfferwallCompletion"
  ADD COLUMN "status"     TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "adminNotes" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewedBy" INTEGER;

-- Existing rows were credited at completion time under the old self-attested
-- flow, so they are already paid. Marking them CREDITED keeps the admin queue
-- showing only genuinely unreviewed claims, and stops the new approve action
-- from paying a second time for work that was already settled.
UPDATE "OfferwallCompletion" SET "status" = 'CREDITED', "reviewedAt" = "completedAt";

CREATE INDEX "OfferwallCompletion_status_idx" ON "OfferwallCompletion"("status");
