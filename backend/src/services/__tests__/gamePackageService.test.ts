import os from 'os';
import path from 'path';
import fs from 'fs';

const STORE = fs.mkdtempSync(path.join(os.tmpdir(), 'games-store-'));
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_DIR = STORE;
process.env.PUBLIC_API_URL = 'https://api.example.com';
process.env.GAMES_SDK_URL = 'https://games.example.com/sdk/reelgames.js';

import AdmZip from 'adm-zip';
import { readGameZip, injectSdk, scanBuiltinAudioKeys, storeGamePackage } from '../gamePackageService';

const makeZip = (files: Record<string, string>): Buffer => {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(files)) zip.addFile(name, Buffer.from(content));
  return zip.toBuffer();
};

afterAll(() => fs.rmSync(STORE, { recursive: true, force: true }));

describe('readGameZip', () => {
  it('accepts index.html at the root', () => {
    const { files } = readGameZip(makeZip({ 'index.html': '<html></html>', 'js/main.js': 'x' }));
    expect(files.map((f) => f.path).sort()).toEqual(['index.html', 'js/main.js']);
  });

  it('strips a single wrapping folder', () => {
    const { files } = readGameZip(makeZip({ 'mygame/index.html': '<html></html>', 'mygame/a.png': 'x' }));
    expect(files.map((f) => f.path).sort()).toEqual(['a.png', 'index.html']);
  });

  it('rejects a zip without index.html', () => {
    expect(() => readGameZip(makeZip({ 'main.js': 'x' }))).toThrow(/index\.html/);
  });

  it('skips disallowed file types and hidden / macOS junk', () => {
    const { files, skipped } = readGameZip(makeZip({
      'index.html': '<html></html>',
      'server.php': '<?php ?>',
      '__MACOSX/._index.html': 'x',
      '.DS_Store': 'x',
    }));
    expect(files.map((f) => f.path)).toEqual(['index.html']);
    expect(skipped).toContain('server.php');
  });

  it('rejects garbage input', () => {
    expect(() => readGameZip(Buffer.from('not a zip'))).toThrow(/valid zip/);
  });
});

describe('injectSdk', () => {
  it('adds the runtime right after the charset meta', () => {
    const out = injectSdk('<html><head><meta charset="utf-8"><title>x</title></head></html>', 'demo');
    expect(out).toMatch(/<meta charset="utf-8">\n<script src="https:\/\/games\.example\.com\/sdk\/reelgames\.js" data-game="demo"><\/script>/);
  });

  it('adds a charset when the page has none', () => {
    const out = injectSdk('<html><head><title>x</title></head></html>', 'demo');
    expect(out).toContain('<meta charset="utf-8">');
    expect(out).toContain('data-game="demo"');
  });

  it('does not inject twice, but tags an existing runtime with the slug', () => {
    const page = '<head><script src="../sdk/reelgames.js?v=1"></script></head>';
    const out = injectSdk(page, 'demo');
    expect(out.match(/reelgames\.js/g)).toHaveLength(1);
    expect(out).toContain('data-game="demo"');
  });
});

describe('scanBuiltinAudioKeys', () => {
  it('finds Phaser load.audio keys', () => {
    const keys = scanBuiltinAudioKeys([
      { path: 'js/load.js', data: Buffer.from("game.load.audio('jump', 'a.mp3'); this.load.audio(\"bgm\", ['b.ogg'])") },
      { path: 'a.png', data: Buffer.from("load.audio('ignored')") },
    ]);
    expect(keys).toEqual(['bgm', 'jump']);
  });
});

describe('storeGamePackage', () => {
  it('writes a versioned copy with the runtime injected', async () => {
    const result = await storeGamePackage('demo-game', 3, makeZip({
      'index.html': '<html><head><meta charset="utf-8"></head><body></body></html>',
      'js/main.js': "game.load.audio('boom', 'boom.mp3')",
      'thumbnail.png': 'png',
    }));
    expect(result.entryUrl).toBe('https://api.example.com/play/games/demo-game/v3/index.html');
    expect(result.thumbnailUrl).toBe('https://api.example.com/play/games/demo-game/v3/thumbnail.png');
    expect(result.builtinAudioKeys).toEqual(['boom']);
    const html = fs.readFileSync(path.join(STORE, 'games/demo-game/v3/index.html'), 'utf8');
    expect(html).toContain('data-game="demo-game"');
  });

  it('rejects an invalid slug', async () => {
    await expect(storeGamePackage('../etc', 1, makeZip({ 'index.html': 'x' }))).rejects.toThrow(/slug/);
  });
});
