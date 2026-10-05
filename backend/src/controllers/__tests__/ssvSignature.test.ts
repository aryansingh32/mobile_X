// AdMob SSV is the only path that pays coins for rewarded ads, so both the
// key URL and the signature check are pinned here. The URL was once wrong
// (a 404), which silently failed every callback.

jest.mock('../../config/db', () => ({ __esModule: true, default: {} }));
jest.mock('../../services/queueService', () => ({ __esModule: true, redisConnection: {} }));
jest.mock('uuid', () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }));

import crypto from 'crypto';
import { ADMOB_SSV_KEYS_URL, adUnitNumber, verifySsvSignature } from '../rewardsController';

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

// Google signs the query up to `&signature=` and sends the signature
// base64url-encoded without padding.
const signedQuery = (params: string) => {
  const sig = crypto.createSign('SHA256').update(params).sign(privateKey).toString('base64url');
  return { query: `${params}&signature=${sig}&key_id=3335741209`, sig };
};

const PARAMS = 'ad_network=5450213213286189855&ad_unit=1234567890&custom_data=v2%3A2%3AREWARDED&reward_amount=1&reward_item=coins&timestamp=1791216933563&transaction_id=123abc&user_id=2';

describe('AdMob SSV verification', () => {
  it('uses Google\'s documented verifier keys URL', () => {
    expect(ADMOB_SSV_KEYS_URL).toBe('https://www.gstatic.com/admob/reward/verifier-keys.json');
  });

  it('accepts a callback signed by the key', () => {
    const { query, sig } = signedQuery(PARAMS);
    expect(verifySsvSignature(query, sig, pem)).toBe(true);
  });

  it('rejects a callback whose parameters were changed', () => {
    const { query, sig } = signedQuery(PARAMS);
    const tampered = query.replace('reward_amount=1', 'reward_amount=100');
    expect(verifySsvSignature(tampered, sig, pem)).toBe(false);
  });

  it('rejects a signature from another key', () => {
    const other = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const sig = crypto.createSign('SHA256').update(PARAMS).sign(other.privateKey).toString('base64url');
    expect(verifySsvSignature(`${PARAMS}&signature=${sig}&key_id=1`, sig, pem)).toBe(false);
  });

  it('rejects garbage signatures and queries without a signature', () => {
    expect(verifySsvSignature(`${PARAMS}&signature=AAAA&key_id=1`, 'AAAA', pem)).toBe(false);
    expect(verifySsvSignature(PARAMS, 'AAAA', pem)).toBe(false);
  });
});

describe('adUnitNumber', () => {
  it('matches Google\'s bare ad_unit against the configured full ID', () => {
    expect(adUnitNumber('ca-app-pub-9240675969662866/6567366204')).toBe('6567366204');
    expect(adUnitNumber('6567366204')).toBe('6567366204');
    expect(adUnitNumber(' ca-app-pub-1/2 ')).toBe('2');
  });
});
