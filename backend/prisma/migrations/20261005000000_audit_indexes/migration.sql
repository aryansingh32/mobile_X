-- Indexes for the daily-cap counts (CoinLedger by user+source+time), the
-- withdrawal lists, and ad-event session lookups / retention purges.
CREATE INDEX IF NOT EXISTS "CoinLedger_userId_source_timestamp_idx" ON "CoinLedger"("userId", "source", "timestamp");
CREATE INDEX IF NOT EXISTS "Withdrawal_userId_status_idx" ON "Withdrawal"("userId", "status");
CREATE INDEX IF NOT EXISTS "Withdrawal_status_requestedAt_idx" ON "Withdrawal"("status", "requestedAt");
CREATE INDEX IF NOT EXISTS "AdEvent_sessionId_idx" ON "AdEvent"("sessionId");
CREATE INDEX IF NOT EXISTS "AdEvent_timestamp_idx" ON "AdEvent"("timestamp");
