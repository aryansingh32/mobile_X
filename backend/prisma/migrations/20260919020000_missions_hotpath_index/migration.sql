-- routes/telemetry.ts looks up missions by (isActive, metricType) on every
-- telemetry flush — the hottest query in the app. The Missions table had no
-- indexes whatsoever, so each of those was a sequential scan.
CREATE INDEX "Missions_isActive_metricType_idx" ON "Missions"("isActive", "metricType");
