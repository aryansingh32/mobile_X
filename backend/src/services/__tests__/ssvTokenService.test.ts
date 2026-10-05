process.env.JWT_SECRET = 'test-jwt-secret';

import { issueSsvCustomData, verifySsvCustomData, isSsvToken, sanitizeDeviceId } from '../ssvTokenService';

describe('ssvTokenService', () => {
  it('round-trips the trusted claims', () => {
    const token = issueSsvCustomData(42, 'REWARDED', 'device-abc');
    expect(isSsvToken(token)).toBe(true);
    expect(verifySsvCustomData(token)).toEqual({ userId: 42, adType: 'REWARDED', deviceId: 'device-abc' });
  });

  it('rejects a token whose user id was changed', () => {
    const token = issueSsvCustomData(42, 'REWARDED', 'd');
    const forged = token.replace(':42:', ':43:');
    expect(verifySsvCustomData(forged)).toBeNull();
  });

  it('rejects a token whose ad type was escalated', () => {
    const token = issueSsvCustomData(42, 'REWARDED_DISCOVER', 'd');
    expect(verifySsvCustomData(token.replace('REWARDED_DISCOVER', 'REWARDED'))).toBeNull();
  });

  it('rejects an expired token', () => {
    const realNow = Date.now;
    const token = issueSsvCustomData(1, 'REWARDED', 'd');
    Date.now = () => realNow() + 3 * 60 * 60 * 1000;
    try {
      expect(verifySsvCustomData(token)).toBeNull();
    } finally {
      Date.now = realNow;
    }
  });

  it('rejects the legacy client-composed format', () => {
    expect(isSsvToken('42:device:REWARDED')).toBe(false);
    expect(verifySsvCustomData('42:device:REWARDED')).toBeNull();
  });

  it('strips separators from the device id so the token stays parseable', () => {
    expect(sanitizeDeviceId('a:b|c d')).toBe('abcd');
    expect(sanitizeDeviceId(undefined)).toBe('null');
  });
});
