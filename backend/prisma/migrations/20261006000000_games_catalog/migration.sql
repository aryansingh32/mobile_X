-- CreateTable
CREATE TABLE "Game" (
    "id" SERIAL NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subtitle" TEXT NOT NULL DEFAULT 'Arcade',
    "accent" TEXT NOT NULL DEFAULT '#FFD700',
    "iconName" TEXT NOT NULL DEFAULT 'Gamepad2',
    "orientation" TEXT NOT NULL DEFAULT 'portrait',
    "source" TEXT NOT NULL DEFAULT 'STATIC',
    "entryUrl" TEXT NOT NULL,
    "thumbnailUrl" TEXT,
    "thumbnailKey" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "audioSlots" JSONB NOT NULL DEFAULT '[]',
    "builtinAudioKeys" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Game_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameAudio" (
    "id" SERIAL NOT NULL,
    "gameId" INTEGER NOT NULL,
    "slot" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "volume" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "loop" BOOLEAN NOT NULL DEFAULT false,
    "originalName" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GameAudio_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Game_slug_key" ON "Game"("slug");

-- CreateIndex
CREATE INDEX "Game_enabled_sortOrder_idx" ON "Game"("enabled", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "GameAudio_gameId_slot_key" ON "GameAudio"("gameId", "slot");

-- AddForeignKey
ALTER TABLE "GameAudio" ADD CONSTRAINT "GameAudio_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE CASCADE ON UPDATE CASCADE;

