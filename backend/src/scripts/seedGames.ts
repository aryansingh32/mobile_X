/**
 * seedGames.ts — imports the games that ship on the static games site
 * (prisma/games-seed.json) into the admin-managed Game table.
 *
 * Run: npm run seed:games            (create missing games only)
 *      npm run seed:games -- --force (also refresh code-derived fields:
 *                                     audio slots and built-in sound keys;
 *                                     admin-edited titles/order/etc. are kept)
 *
 * GAMES_STATIC_BASE_URL defaults to https://games-9up.pages.dev.
 */
import fs from 'fs';
import path from 'path';
import prisma from '../config/db';

type SeedGame = {
  slug: string;
  title: string;
  subtitle: string;
  accent: string;
  iconName: string;
  orientation: string;
  path: string;
  thumbnail: string | null;
  sortOrder: number;
  audioSlots: string[];
  builtinAudioKeys: string[];
};

const FORCE = process.argv.includes('--force');
const BASE = (process.env.GAMES_STATIC_BASE_URL || 'https://games-9up.pages.dev').replace(/\/+$/, '');

async function main() {
  const file = path.join(__dirname, '../../prisma/games-seed.json');
  const games: SeedGame[] = JSON.parse(fs.readFileSync(file, 'utf8'));
  let created = 0;
  let refreshed = 0;
  for (const g of games) {
    const existing = await prisma.game.findUnique({ where: { slug: g.slug } });
    if (!existing) {
      await prisma.game.create({
        data: {
          slug: g.slug,
          title: g.title,
          subtitle: g.subtitle,
          accent: g.accent,
          iconName: g.iconName,
          orientation: g.orientation,
          source: 'STATIC',
          entryUrl: `${BASE}/${g.path}/`,
          thumbnailUrl: g.thumbnail ? `${BASE}/${g.thumbnail}` : null,
          sortOrder: g.sortOrder,
          audioSlots: g.audioSlots,
          builtinAudioKeys: g.builtinAudioKeys,
          enabled: true,
        },
      });
      created++;
    } else if (FORCE && existing.source === 'STATIC') {
      await prisma.game.update({
        where: { id: existing.id },
        data: { audioSlots: g.audioSlots, builtinAudioKeys: g.builtinAudioKeys },
      });
      refreshed++;
    }
  }
  console.log(`Games: ${created} created, ${refreshed} refreshed, ${games.length - created - refreshed} unchanged`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
