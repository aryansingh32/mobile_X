-- These tables were created with `prisma db push` and never had a migration,
-- so `prisma migrate deploy` (run by `npm start`) could not build a fresh
-- database: 20260919010000 fails with `relation "OfferwallCompletion" does
-- not exist`. Everything here is idempotent, so on databases that already
-- have the tables this migration is a no-op.
--
-- OfferwallCompletion is created as it was before 20260919010000, which adds
-- the approval columns; the AdEvent indexes come from 20261005000000.

CREATE TABLE IF NOT EXISTS "OfferwallTask" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "imageUrl" TEXT,
    "rewardCoins" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "externalUrl" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" INTEGER,

    CONSTRAINT "OfferwallTask_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "OfferwallCompletion" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "taskId" INTEGER,
    "taskTitle" TEXT NOT NULL,
    "rewardCoins" INTEGER NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfferwallCompletion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AffiliateProduct" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "vibReward" INTEGER NOT NULL,
    "affiliateUrl" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "section" TEXT NOT NULL DEFAULT 'GENERAL',
    "clickCount" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" INTEGER,

    CONSTRAINT "AffiliateProduct_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AffiliateBanner" (
    "id" SERIAL NOT NULL,
    "imageUrl" TEXT NOT NULL,
    "linkType" TEXT NOT NULL,
    "linkValue" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" INTEGER,

    CONSTRAINT "AffiliateBanner_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AffiliatePurchase" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "productId" INTEGER,
    "productTitle" TEXT NOT NULL,
    "vibReward" INTEGER NOT NULL,
    "amount" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "clickedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creditedAt" TIMESTAMP(3),
    "creditedBy" INTEGER,
    "adminNotes" TEXT,

    CONSTRAINT "AffiliatePurchase_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DailyUserStats" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "coinsEarned" INTEGER NOT NULL DEFAULT 0,
    "adsWatched" INTEGER NOT NULL DEFAULT 0,
    "sessionCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "DailyUserStats_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "UserActivityEvent" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "eventType" TEXT NOT NULL DEFAULT 'HEARTBEAT',
    "currentScreen" TEXT,
    "sessionDurationSec" INTEGER NOT NULL DEFAULT 0,
    "appVersion" TEXT,
    "appVersionNumber" TEXT,
    "platform" TEXT,
    "deviceType" TEXT,
    "deviceId" TEXT,
    "timezone" TEXT,
    "traceId" TEXT,
    "ipAddress" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserActivityEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AdPlacement" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "screen" TEXT NOT NULL,
    "adFormat" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "intervalMin" INTEGER NOT NULL DEFAULT 3,
    "intervalMax" INTEGER NOT NULL DEFAULT 6,
    "cooldownSeconds" INTEGER NOT NULL DEFAULT 45,
    "maxPerSession" INTEGER NOT NULL DEFAULT 8,
    "skipFirstNActions" INTEGER NOT NULL DEFAULT 2,
    "adUnitKey" TEXT NOT NULL,
    "titleKey" TEXT,
    "descriptionKey" TEXT,
    "ctaLabelKey" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" INTEGER,

    CONSTRAINT "AdPlacement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AdRewardRule" (
    "id" SERIAL NOT NULL,
    "adType" TEXT NOT NULL,
    "coinsAwarded" INTEGER NOT NULL DEFAULT 50,
    "dailyCapForType" INTEGER NOT NULL DEFAULT 10,
    "cooldownSeconds" INTEGER NOT NULL DEFAULT 45,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "requiresFullWatch" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" INTEGER,

    CONSTRAINT "AdRewardRule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DailyCapPolicy" (
    "id" SERIAL NOT NULL,
    "tier" TEXT NOT NULL,
    "maxAdsPerDay" INTEGER NOT NULL DEFAULT 20,
    "maxCoinsPerDay" INTEGER NOT NULL DEFAULT 1000,
    "minCooldownSeconds" INTEGER NOT NULL DEFAULT 45,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyCapPolicy_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ContentString" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "screen" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "description" TEXT,
    "variant" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" INTEGER,

    CONSTRAINT "ContentString_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "FeatureFlag" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "rolloutPercent" INTEGER NOT NULL DEFAULT 100,
    "description" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" INTEGER,

    CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ScreenSection" (
    "id" SERIAL NOT NULL,
    "screen" TEXT NOT NULL,
    "sectionKey" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "layoutVariant" TEXT NOT NULL DEFAULT 'default',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScreenSection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AdEvent" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "placementKey" TEXT NOT NULL,
    "adType" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "screen" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "errorCode" TEXT,
    "latencyMs" INTEGER,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "OfferwallTask_isActive_sortOrder_idx" ON "OfferwallTask"("isActive", "sortOrder");

CREATE INDEX IF NOT EXISTS "OfferwallCompletion_taskId_idx" ON "OfferwallCompletion"("taskId");

CREATE UNIQUE INDEX IF NOT EXISTS "OfferwallCompletion_userId_taskId_key" ON "OfferwallCompletion"("userId", "taskId");

CREATE INDEX IF NOT EXISTS "AffiliateProduct_section_isActive_sortOrder_idx" ON "AffiliateProduct"("section", "isActive", "sortOrder");

CREATE INDEX IF NOT EXISTS "AffiliatePurchase_userId_clickedAt_idx" ON "AffiliatePurchase"("userId", "clickedAt");

CREATE INDEX IF NOT EXISTS "AffiliatePurchase_status_idx" ON "AffiliatePurchase"("status");

CREATE INDEX IF NOT EXISTS "DailyUserStats_date_idx" ON "DailyUserStats"("date");

CREATE UNIQUE INDEX IF NOT EXISTS "DailyUserStats_userId_date_key" ON "DailyUserStats"("userId", "date");

CREATE INDEX IF NOT EXISTS "UserActivityEvent_userId_createdAt_idx" ON "UserActivityEvent"("userId", "createdAt");

CREATE INDEX IF NOT EXISTS "UserActivityEvent_eventType_createdAt_idx" ON "UserActivityEvent"("eventType", "createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "AdPlacement_key_key" ON "AdPlacement"("key");

CREATE INDEX IF NOT EXISTS "AdPlacement_screen_idx" ON "AdPlacement"("screen");

CREATE UNIQUE INDEX IF NOT EXISTS "AdRewardRule_adType_key" ON "AdRewardRule"("adType");

CREATE UNIQUE INDEX IF NOT EXISTS "DailyCapPolicy_tier_key" ON "DailyCapPolicy"("tier");

CREATE UNIQUE INDEX IF NOT EXISTS "ContentString_key_key" ON "ContentString"("key");

CREATE INDEX IF NOT EXISTS "ContentString_screen_idx" ON "ContentString"("screen");

CREATE UNIQUE INDEX IF NOT EXISTS "ContentString_key_locale_variant_key" ON "ContentString"("key", "locale", "variant");

CREATE UNIQUE INDEX IF NOT EXISTS "FeatureFlag_key_key" ON "FeatureFlag"("key");

CREATE INDEX IF NOT EXISTS "ScreenSection_screen_idx" ON "ScreenSection"("screen");

CREATE UNIQUE INDEX IF NOT EXISTS "ScreenSection_screen_sectionKey_key" ON "ScreenSection"("screen", "sectionKey");

CREATE INDEX IF NOT EXISTS "AdEvent_userId_timestamp_idx" ON "AdEvent"("userId", "timestamp");

CREATE INDEX IF NOT EXISTS "AdEvent_placementKey_eventType_timestamp_idx" ON "AdEvent"("placementKey", "eventType", "timestamp");

CREATE INDEX IF NOT EXISTS "AdEvent_adType_eventType_idx" ON "AdEvent"("adType", "eventType");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OfferwallCompletion_userId_fkey') THEN
    ALTER TABLE "OfferwallCompletion" ADD CONSTRAINT "OfferwallCompletion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OfferwallCompletion_taskId_fkey') THEN
    ALTER TABLE "OfferwallCompletion" ADD CONSTRAINT "OfferwallCompletion_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "OfferwallTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AffiliatePurchase_userId_fkey') THEN
    ALTER TABLE "AffiliatePurchase" ADD CONSTRAINT "AffiliatePurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AffiliatePurchase_productId_fkey') THEN
    ALTER TABLE "AffiliatePurchase" ADD CONSTRAINT "AffiliatePurchase_productId_fkey" FOREIGN KEY ("productId") REFERENCES "AffiliateProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DailyUserStats_userId_fkey') THEN
    ALTER TABLE "DailyUserStats" ADD CONSTRAINT "DailyUserStats_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UserActivityEvent_userId_fkey') THEN
    ALTER TABLE "UserActivityEvent" ADD CONSTRAINT "UserActivityEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Columns that were pushed onto tables the init migration created.

ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT,
ADD COLUMN IF NOT EXISTS "isDiscoverFilter" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Missions" ADD COLUMN IF NOT EXISTS "activeFrom" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "activeTo" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "difficulty" TEXT NOT NULL DEFAULT 'EASY',
ADD COLUMN IF NOT EXISTS "iconEmoji" TEXT NOT NULL DEFAULT '🎯',
ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "metricType" TEXT NOT NULL DEFAULT 'CUSTOM',
ADD COLUMN IF NOT EXISTS "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "RssSource" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT,
ADD COLUMN IF NOT EXISTS "isDiscoverFilter" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lastDailyBonus" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "lifetimeAdsWatched" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "lifetimeGamesPlayed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "lifetimeNewsReads" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "lifetimeOfferwallTasks" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "lifetimeScreentimeMin" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "lifetimeShortsWatched" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "streakFreezes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "totalCoinsEarned" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Withdrawal" ADD COLUMN IF NOT EXISTS "color" TEXT,
ADD COLUMN IF NOT EXISTS "deliveryAddress" TEXT,
ADD COLUMN IF NOT EXISTS "mobileNumber" TEXT,
ADD COLUMN IF NOT EXISTS "size" TEXT,
ADD COLUMN IF NOT EXISTS "trackingId" TEXT,
ADD COLUMN IF NOT EXISTS "trackingStatus" TEXT;

ALTER TABLE "YoutubeVideoPool" ADD COLUMN IF NOT EXISTS "isTrending" BOOLEAN NOT NULL DEFAULT false;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Withdrawal_catalogItemId_fkey') THEN
    ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_catalogItemId_fkey" FOREIGN KEY ("catalogItemId") REFERENCES "CatalogItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
